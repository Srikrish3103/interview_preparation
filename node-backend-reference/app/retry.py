# TOPIC: Retry with exponential backoff (try again, wait longer each time).
import time


def retry(fn, attempts: int = 3, base_delay: float = 0.1):
    for i in range(attempts):
        try:
            return fn()
        except Exception:
            if i == attempts - 1:
                raise  # out of tries: give up and tell the caller
            time.sleep(base_delay * (2 ** i))  # 0.1s, 0.2s, 0.4s ...
