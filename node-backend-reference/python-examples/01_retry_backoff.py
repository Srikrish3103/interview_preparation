"""
TOPIC: Retries with exponential backoff + jitter.
Mirrors: apps/backend/src/shared/retry.ts

Wait longer after each failure (200 ms, 400 ms, 800 ms ...) and add a little randomness,
so many clients don't all retry at the same moment.
Run the demo:  python 01_retry_backoff.py
"""

import random
import time
from typing import Callable, TypeVar

T = TypeVar("T")


def backoff_delay(attempt: int, base_ms: int, max_ms: int = 30_000, rand: Callable[[], float] = random.random) -> int:
    """Delay in ms before retry number `attempt` (attempt starts at 1)."""
    exp = min(max_ms, base_ms * 2 ** (attempt - 1))
    jitter = exp * 0.2 * (rand() * 2 - 1)  # +/-20%
    return max(0, round(exp + jitter))


def with_retry(
    fn: Callable[[int], T],
    max_attempts: int,
    base_ms: int,
    should_retry: Callable[[Exception], bool] = lambda e: True,
    sleep: Callable[[float], None] = time.sleep,
) -> T:
    last_error: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return fn(attempt)
        except Exception as err:  # noqa: BLE001 - we decide below what is retryable
            last_error = err
            if not should_retry(err) or attempt == max_attempts:
                break
            sleep(backoff_delay(attempt, base_ms) / 1000)
    assert last_error is not None
    raise last_error


if __name__ == "__main__":
    class Flaky(Exception):
        pass

    def call(attempt: int) -> str:
        print(f"attempt {attempt}")
        if attempt < 3:
            raise Flaky("timeout")
        return "ok"

    print("result:", with_retry(call, max_attempts=5, base_ms=200))
