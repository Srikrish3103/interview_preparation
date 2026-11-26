/**
 * TOPIC: Redis caching — cache-aside pattern + versioned keys for invalidation.
 *
 *  read:  value = GET key  -> hit? return : (load from DB, SET key EX ttl, return)
 *  write: INCR tenant version -> every old key for that tenant is now unreachable (expires by TTL).
 *
 * Versioned keys avoid "KEYS cost:*" / SCAN-and-delete, which is slow on big Redis instances.
 */
import { Redis } from 'ioredis';
import { cacheHits } from '../observability/metrics.js';

export interface Cache {
  getOrLoad<T>(tenantId: string, key: string, loader: () => Promise<T>): Promise<{ value: T; hit: boolean }>;
  invalidateTenant(tenantId: string): Promise<void>;
}

export class RedisCache implements Cache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
  ) {}

  private async version(tenantId: string): Promise<string> {
    return (await this.redis.get(`cache:v:${tenantId}`)) ?? '0';
  }

  async getOrLoad<T>(tenantId: string, key: string, loader: () => Promise<T>) {
    const fullKey = `cache:${tenantId}:v${await this.version(tenantId)}:${key}`;
    const cached = await this.redis.get(fullKey);
    if (cached !== null) {
      cacheHits.inc({ result: 'hit' });
      return { value: JSON.parse(cached) as T, hit: true };
    }
    cacheHits.inc({ result: 'miss' });
    const value = await loader();
    await this.redis.set(fullKey, JSON.stringify(value), 'EX', this.ttlSeconds);
    return { value, hit: false };
  }

  async invalidateTenant(tenantId: string): Promise<void> {
    await this.redis.incr(`cache:v:${tenantId}`);
  }
}
