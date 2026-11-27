"""
TOPIC: Circuit breaker (stop calling a service that is down).
Mirrors: apps/backend/src/shared/circuit-breaker.ts

  CLOSED --(N failures)--> OPEN --(cooldown passes)--> HALF_OPEN
    ^                                                     |
    +------------- trial call succeeds -------------------+
                   trial call fails -> back to OPEN

While OPEN, calls fail immediately instead of waiting for a timeout.
"""

import time
from typing import Callable, TypeVar

T = TypeVar("T")


class CircuitOpenError(Exception):
    pass


class CircuitBreaker:
    def __init__(self, failure_threshold: int = 3, cooldown_s: float = 10.0, now: Callable[[], float] = time.monotonic):
        self.failure_threshold = failure_threshold
        self.cooldown_s = cooldown_s
        self.now = now
        self.state = "CLOSED"
        self.failures = 0
        self.opened_at = 0.0

    @property
    def current_state(self) -> str:
        if self.state == "OPEN" and self.now() - self.opened_at >= self.cooldown_s:
            self.state = "HALF_OPEN"
        return self.state

    def call(self, fn: Callable[[], T]) -> T:
        if self.current_state == "OPEN":
            raise CircuitOpenError("circuit is open")
        try:
            result = fn()
        except Exception:
            self.failures += 1
            if self.state == "HALF_OPEN" or self.failures >= self.failure_threshold:
                self.state = "OPEN"
                self.opened_at = self.now()
            raise
        self.failures = 0
        self.state = "CLOSED"
        return result


if __name__ == "__main__":
    cb = CircuitBreaker(failure_threshold=2, cooldown_s=1)

    def broken():
        raise ConnectionError("pricing API down")

    for i in range(3):
        try:
            cb.call(broken)
        except Exception as e:
            print(f"call {i + 1}: {type(e).__name__}: {e}  state={cb.current_state}")
