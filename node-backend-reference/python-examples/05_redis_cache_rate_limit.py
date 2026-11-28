"""
TOPIC: Redis for caching (cache-aside) and rate limiting.
Mirrors: apps/backend/src/cache/cache.ts and src/cache/rate-limiter.ts

Cache-aside: check Redis; on a miss, load from the database and store it with a TTL.
Versioned keys: writing bumps a per-tenant version, so every old key becomes unreachable
(no slow KEYS/SCAN deletes).
Rate limit: INCR a counter per tenant per minute. INCR is atomic, so it is correct across many servers.
"""

import json
import os
import time
from typing import Callable, TypeVar

import redis

T = TypeVar("T")
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")


class RedisCache:
    def __init__(self, client: redis.Redis, ttl_seconds: int = 60):
        self.r = client
        self.ttl = ttl_seconds

    def _version(self, tenant_id: str) -> str:
        return self.r.get(f"cache:v:{tenant_id}") or "0"

    def get_or_load(self, tenant_id: str, key: str, loader: Callable[[], T]) -> tuple[T, bool]:
        full_key = f"cache:{tenant_id}:v{self._version(tenant_id)}:{key}"
        cached = self.r.get(full_key)
        if cached is not None:
            return json.loads(cached), True  # cache hit
        value = loader()  # cache miss: go to the database
        self.r.set(full_key, json.dumps(value), ex=self.ttl)
        return value, False

    def invalidate_tenant(self, tenant_id: str) -> None:
        self.r.incr(f"cache:v:{tenant_id}")


class RedisRateLimiter:
    """Fixed window: at most `limit` calls per tenant per minute."""

    def __init__(self, client: redis.Redis, limit_per_minute: int, now: Callable[[], float] = time.time):
        self.r = client
        self.limit = limit_per_minute
        self.now = now

    def hit(self, subject: str) -> tuple[bool, int]:
        """Returns (allowed, seconds_until_retry)."""
        now_ms = self.now() * 1000
        window = int(now_ms // 60_000)
        key = f"rl:{subject}:{window}"
        pipe = self.r.pipeline()
        pipe.incr(key)
        pipe.expire(key, 61)
        count, _ = pipe.execute()
        retry_after = int(((window + 1) * 60_000 - now_ms) // 1000) + 1
        return count <= self.limit, retry_after


if __name__ == "__main__":
    client = redis.from_url(REDIS_URL)
    cache = RedisCache(client, ttl_seconds=60)
    value, hit = cache.get_or_load("demo-tenant", "summary", lambda: {"totalCostUsd": 9.6})
    print("first call  hit=", hit, value)
    value, hit = cache.get_or_load("demo-tenant", "summary", lambda: {"totalCostUsd": 9.6})
    print("second call hit=", hit, value)
    limiter = RedisRateLimiter(client, limit_per_minute=3)
    print([limiter.hit("demo-tenant")[0] for _ in range(4)])  # [True, True, True, False]
