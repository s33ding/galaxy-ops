"""Drive login lockout per IP (backoff.py): 5 free tries, then 30 s, 90 s, 270 s ... up to 6 h."""
import backoff
import pytest

IP = "192.168.15.99"


@pytest.fixture(autouse=True)
def _db(drive_db):
    return drive_db


def test_first_four_failures_do_not_lock():
    for left in (4, 3, 2, 1):
        assert backoff.failure(IP) == 0
        assert backoff.remaining_free(IP) == left
    assert backoff.retry_after(IP) == 0


def test_fifth_failure_locks_then_each_lock_is_three_times_longer():
    for _ in range(4):
        backoff.failure(IP)
    assert backoff.failure(IP) == 30
    assert 29 <= backoff.retry_after(IP) <= 30
    assert backoff.remaining_free(IP) == 0
    assert backoff.failure(IP) == 90
    assert backoff.failure(IP) == 270


def test_lock_never_exceeds_the_maximum(monkeypatch):
    for _ in range(30):
        lock = backoff.failure(IP)
    assert lock == backoff.MAX_LOCK


def test_success_clears_the_ip():
    for _ in range(6):
        backoff.failure(IP)
    backoff.success(IP)
    assert backoff.retry_after(IP) == 0
    assert backoff.remaining_free(IP) == backoff.FREE_ATTEMPTS


def test_ips_are_independent():
    for _ in range(5):
        backoff.failure(IP)
    assert backoff.retry_after("192.168.15.100") == 0


def test_old_failures_are_forgotten(monkeypatch):
    for _ in range(5):
        backoff.failure(IP)
    real = backoff.time.time
    monkeypatch.setattr(backoff.time, "time", lambda: real() + backoff.FORGET_AFTER + 1)
    assert backoff.retry_after(IP) == 0
    assert backoff.remaining_free(IP) == backoff.FREE_ATTEMPTS
