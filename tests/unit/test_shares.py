"""Temporary public share links (shares.py)."""
import pytest
import shares


@pytest.fixture(autouse=True)
def _db(drive_db):
    return drive_db


def test_create_and_lookup():
    link = shares.create("local", "Movies/a.mp4", hours=1)
    assert len(link["token"]) >= 20          # secrets.token_urlsafe(16)
    found = shares.lookup(link["token"])
    assert found == {"store": "local", "path": "Movies/a.mp4", "expires": link["expires"]}


def test_tokens_are_unique():
    assert len({shares.create("local", "f")["token"] for _ in range(50)}) == 50


@pytest.mark.parametrize("token", ["", "x" * 65, "not-a-token", None])
def test_unknown_or_bad_tokens_find_nothing(token):
    assert shares.lookup(token) is None


def test_expired_link_finds_nothing(monkeypatch):
    link = shares.create("local", "f", hours=1)
    real = shares.time.time
    monkeypatch.setattr(shares.time, "time", lambda: real() + 2 * 3600)
    assert shares.lookup(link["token"]) is None


def test_duration_is_clamped():
    now = shares.time.time()
    assert shares.create("local", "f", hours=10_000)["expires"] <= now + shares.MAX_HOURS * 3600 + 1
    assert shares.create("local", "f", hours=0)["expires"] >= now + 0.25 * 3600 - 1


def test_revoke():
    link = shares.create("local", "f")
    shares.revoke(link["token"])
    assert shares.lookup(link["token"]) is None
