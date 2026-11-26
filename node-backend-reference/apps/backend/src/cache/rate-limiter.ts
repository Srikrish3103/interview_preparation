/**
 * TOPIC: Rate limiting with Redis (fixed window counter).
 * key = rl:<tenant>:<current minute>. INCR is atomic, so it is correct across many API pods.
 * (Sliding-window / token-bucket are smoother; fixed window is the simplest to explain.)
 */
import { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class RedisRateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly limitPerMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  async hit(subject: string): Promise<RateLimitResult> {
    const nowMs = this.now();
    const window = Math.floor(nowMs / 60_000);
    const key = `rl:${subject}:${window}`;
    const [[, count]] = (await this.redis.multi().incr(key).expire(key, 61).exec()) as [[null, number], unknown];
    const retryAfterSeconds = Math.ceil(((window + 1) * 60_000 - nowMs) / 1000);
    return {
      allowed: count <= this.limitPerMinute,
      remaining: Math.max(0, this.limitPerMinute - count),
      retryAfterSeconds,
    };
  }
}
