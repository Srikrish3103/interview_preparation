# TOPIC: Caching (keep answers in memory so you don't ask the database again).
import time

_store: dict[str, tuple[float, object]] = {}


def get_or_load(key: str, loader, ttl_seconds: float = 30):
    now = time.time()
    hit = _store.get(key)
    if hit and hit[0] > now:
        return hit[1]  # cache HIT
    value = loader()  # cache MISS: do the slow work
    _store[key] = (now + ttl_seconds, value)
    return value


def clear(key_prefix: str) -> None:
    # Call this after a write, so stale answers are removed.
    for key in [k for k in _store if k.startswith(key_prefix)]:
        del _store[key]
