/**
 * TOPIC: Redis for caching (cache-aside) and rate limiting.
 * Mirrors: apps/backend/src/cache/cache.ts and rate-limiter.ts
 *
 * Cache-aside: check Redis; on a miss, load from the database and store it with a TTL.
 * Versioned keys: invalidating bumps a per-tenant version, so old keys are never read again.
 * Rate limit: INCR a counter per tenant per minute (INCR is atomic across many servers).
 */

import type { Redis } from 'ioredis';

export class RedisCache {
  constructor(private readonly redis: Redis, private readonly ttlSeconds = 60) {}

  private async version(tenantId: string): Promise<string> {
    return (await this.redis.get(`cache:v:${tenantId}`)) ?? '0';
  }

  async getOrLoad<T>(tenantId: string, key: string, loader: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
    const fullKey = `cache:${tenantId}:v${await this.version(tenantId)}:${key}`;
    const cached = await this.redis.get(fullKey);
    if (cached !== null) return { value: JSON.parse(cached) as T, hit: true };
    const value = await loader();
    await this.redis.set(fullKey, JSON.stringify(value), 'EX', this.ttlSeconds);
    return { value, hit: false };
  }

  async invalidateTenant(tenantId: string): Promise<void> {
    await this.redis.incr(`cache:v:${tenantId}`);
  }
}

export class RedisRateLimiter {
  constructor(private readonly redis: Redis, private readonly limitPerMinute: number, private readonly now = Date.now) {}

  /** Returns whether this call is allowed. */
  async hit(subject: string): Promise<boolean> {
    const window = Math.floor(this.now() / 60_000);
    const key = `rl:${subject}:${window}`;
    const [[, count]] = (await this.redis.multi().incr(key).expire(key, 61).exec()) as [[unknown, number], unknown];
    return count <= this.limitPerMinute;
  }
}
