# TOPIC: Unit tests: test one small function on its own.
from app import retry


def test_retry_succeeds_after_failures():
    calls = {"n": 0}

    def flaky():
        calls["n"] += 1
        if calls["n"] < 3:
            raise RuntimeError("temporary")
        return "ok"

    assert retry.retry(flaky, attempts=3, base_delay=0) == "ok"
    assert calls["n"] == 3
