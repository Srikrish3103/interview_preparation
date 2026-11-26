import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedisRateLimiter } from '../../src/cache/rate-limiter.js';
import { createTestContext, resetDatabase, type TestContext } from '../helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  await resetDatabase();
  ctx = await createTestContext({ env: { RATE_LIMIT_PER_MINUTE: '3' } });
});
afterAll(() => ctx.c.close());

describe('rate limiting (Redis fixed window)', () => {
  it('limiter counts per subject and resets next window', async () => {
    let now = 120_000; // start of minute 2
    const rl = new RedisRateLimiter(ctx.c.redis, 2, () => now);
    expect((await rl.hit('t1')).allowed).toBe(true);
    expect((await rl.hit('t1')).allowed).toBe(true);
    const third = await rl.hit('t1');
    expect(third).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    expect((await rl.hit('t2')).allowed).toBe(true); // other subject unaffected
    now += 60_000;
    expect((await rl.hit('t1')).allowed).toBe(true);
  });

  it('API returns 429 with Retry-After after 3 requests/min', async () => {
    const statuses: number[] = [];
    let last;
    for (let i = 0; i < 4; i++) {
      last = await request(ctx.app).post('/v1/auth/login').send({ email: 'x@x.dev', password: 'x' });
      statuses.push(last.status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(Number(last!.headers['retry-after'])).toBeGreaterThan(0);
  });
});
