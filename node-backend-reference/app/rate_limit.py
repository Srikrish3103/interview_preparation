# TOPIC: Rate limiting (max N requests per tenant per minute).
import time

LIMIT = 20
_counts: dict[str, tuple[int, int]] = {}  # tenant -> (minute, count)


def allow(tenant_id: str) -> bool:
    minute = int(time.time() // 60)
    last_minute, count = _counts.get(tenant_id, (minute, 0))
    if last_minute != minute:
        count = 0  # new minute: reset the counter
    if count >= LIMIT:
        return False  # too many requests -> HTTP 429
    _counts[tenant_id] = (minute, count + 1)
    return True
