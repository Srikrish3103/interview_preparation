/** Needs local Postgres (costtracker with migrations) and Redis. Each block skips if its service is down. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Redis } from 'ioredis';
import { withTenant, listClusters, APP_URL } from '../03-tenant-isolation-rls.ts';
import { processUsageEvent } from '../04-idempotent-consumer.ts';
import { RedisCache, RedisRateLimiter } from '../05-redis-cache-rate-limit.ts';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/costtracker';

async function makeTenant(name: string): Promise<string> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  const id = randomUUID();
  await admin.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, name]);
  await admin.end();
  return id;
}

test('RLS hides other tenants rows', async (t) => {
  const pool = new pg.Pool({ connectionString: APP_URL, connectionTimeoutMillis: 2000 });
  try { await pool.query('select 1'); } catch { t.skip('Postgres not reachable'); await pool.end(); return; }
  const a = await makeTenant('tenant-a');
  const b = await makeTenant('tenant-b');
  await withTenant(pool, a, (c) => c.query(
    "INSERT INTO clusters (tenant_id, name, provider, region) VALUES ($1, 'a-cluster', 'aws', 'ap-south-1')", [a]));
  assert.deepEqual(await listClusters(pool, a), ['a-cluster']);
  assert.deepEqual(await listClusters(pool, b), []);
  await pool.end();
});

test('duplicate event is written once', async (t) => {
  const pool = new pg.Pool({ connectionString: APP_URL, connectionTimeoutMillis: 2000 });
  try { await pool.query('select 1'); } catch { t.skip('Postgres not reachable'); await pool.end(); return; }
  const tid = await makeTenant('dup-tenant');
  const clusterId = await withTenant(pool, tid, async (c) => {
    const r = await c.query<{ id: string }>(
      "INSERT INTO clusters (tenant_id, name, provider, region) VALUES ($1, 'dup-cluster', 'aws', 'ap-south-1') RETURNING id", [tid]);
    return r.rows[0]!.id;
  });
  const event = { eventId: randomUUID(), tenantId: tid,
    payload: { clusterId, namespace: 'web', usageDate: '2026-11-01', cpuCoreHours: 2, memoryGbHours: 4 } };
  assert.equal(await processUsageEvent(pool, event, 0.5), 'success');
  assert.equal(await processUsageEvent(pool, event, 0.5), 'duplicate');
  const count = await withTenant(pool, tid, async (c) =>
    (await c.query('SELECT count(*)::int AS n FROM cost_records WHERE event_id = $1', [event.eventId])).rows[0].n);
  assert.equal(count, 1);
  await pool.end();
});

test('cache hit after miss, invalidation forces a reload', async (t) => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379/0', { lazyConnect: true, maxRetriesPerRequest: 1 });
  try { await redis.connect(); } catch { t.skip('Redis not reachable'); redis.disconnect(); return; }
  const tenant = `t-${randomUUID()}`;
  const cache = new RedisCache(redis, 30);
  assert.equal((await cache.getOrLoad(tenant, 'summary', async () => ({ v: 1 }))).hit, false);
  assert.equal((await cache.getOrLoad(tenant, 'summary', async () => ({ v: 1 }))).hit, true);
  await cache.invalidateTenant(tenant);
  assert.equal((await cache.getOrLoad(tenant, 'summary', async () => ({ v: 2 }))).hit, false);
  redis.disconnect();
});

test('rate limiter blocks after the limit', async (t) => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379/0', { lazyConnect: true, maxRetriesPerRequest: 1 });
  try { await redis.connect(); } catch { t.skip('Redis not reachable'); redis.disconnect(); return; }
  const limiter = new RedisRateLimiter(redis, 3, () => 1_000_000);
  const subject = `rl-${randomUUID()}`;
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await limiter.hit(subject));
  assert.deepEqual(results, [true, true, true, false]);
  redis.disconnect();
});
