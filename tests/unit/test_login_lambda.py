"""Lambda galaxy-ops-login: pattern check and lockout per pattern name. AWS is replaced with in-memory fakes."""
import base64
import hashlib
import os

import pytest

PATTERN = [1, 5, 9, 6]


def make_record(path, n=3):
    salt = os.urandom(16)
    canon = f"{n}:".encode() + ",".join(map(str, path)).encode()
    digest = hashlib.scrypt(canon, salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)
    return {"n": n, "salt": base64.b64encode(salt).decode(), "hash": base64.b64encode(digest).decode()}


class FakeDynamo:
    def __init__(self):
        self.items = {}

    def get_item(self, TableName, Key, ConsistentRead):
        item = self.items.get((TableName, Key["name"]["S"]))
        return {"Item": item} if item else {}

    def put_item(self, TableName, Item):
        key = Item.get("name", {}).get("S") or Item.get("ts", {}).get("N")
        self.items[(TableName, key)] = Item


@pytest.fixture
def fn(lambda_module, monkeypatch):
    record = make_record(PATTERN)
    sent = []
    monkeypatch.setattr(lambda_module, "ddb", FakeDynamo())
    monkeypatch.setattr(lambda_module, "_verifier", lambda name: record)
    monkeypatch.setattr(lambda_module, "_telegram", sent.append)
    lambda_module.sent = sent
    return lambda_module


def login(fn, pattern, name="galaxy-ops-login"):
    return fn.lambda_handler({"action": "login", "name": name, "pattern": pattern, "ip": "1.2.3.4"}, None)


@pytest.mark.parametrize("path, ok", [
    ([1, 2, 3, 6], True),
    ([1, 2, 3], False),            # fewer than 4 points
    ([1, 1, 2, 3], False),         # repeated neighbour
    ([0, 2, 3, 4], False),         # outside the grid
    ([1, 2, 3, 10], False),
    ([1, 2, "3", 4], False),       # not an int
    ([1, 2, 3, True], False),      # bool is not accepted as int
    ("1,2,3,4", False),
])
def test_valid_path(lambda_module, path, ok):
    assert lambda_module._valid_path(path, 3) is ok


def test_right_pattern_logs_in(fn):
    assert login(fn, PATTERN) == {"ok": True}
    assert fn.sent == []


def test_wrong_pattern_counts_down_and_alerts(fn):
    assert login(fn, [1, 2, 3, 4]) == {"ok": False, "remaining": 4}
    assert len(fn.sent) == 1 and "errado" in fn.sent[0]


def test_fifth_error_locks_for_five_minutes_even_for_the_right_pattern(fn):
    for _ in range(4):
        login(fn, [1, 2, 3, 4])
    assert login(fn, [1, 2, 3, 4]) == {"ok": False, "locked": 300}
    r = login(fn, PATTERN)
    assert r["ok"] is False and 0 < r["locked"] <= 300
    assert "bloqueado" in fn.sent[-1]


def test_unknown_name_is_refused_without_alert(fn):
    assert login(fn, PATTERN, name="other") == {"ok": False, "error": "unknown name"}
    assert fn.sent == []


def test_locker_key_needs_the_locker_pattern_name(fn):
    r = fn.lambda_handler({"action": "locker_key", "name": "galaxy-ops-login", "pattern": PATTERN}, None)
    assert r == {"ok": False, "error": "unknown name"}


def test_bad_request(fn):
    assert fn.lambda_handler({"action": "drop_tables"}, None) == {"ok": False, "error": "bad request"}
    assert fn.lambda_handler(None, None) == {"ok": False, "error": "bad request"}
