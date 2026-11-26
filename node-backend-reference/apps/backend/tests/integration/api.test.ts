/**
 * End-to-end through HTTP with a REAL Postgres + Redis. Only the broker and Mongo are in-memory.
 */
import { readFile, rm } from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, resetDatabase, type TestContext } from '../helpers.js';

let ctx: TestContext;
let adminA: string;
let tenantA: string;
let clusterA: string;
let adminB: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeAll(async () => {
  await resetDatabase();
  ctx = await createTestContext();
  const a = await request(ctx.app).post('/v1/auth/signup').send({ tenantName: 'Tenant A', email: 'A@a.dev', password: 'password123' });
  adminA = a.body.accessToken;
  tenantA = a.body.tenantId;
  const b = await request(ctx.app).post('/v1/auth/signup').send({ tenantName: 'Tenant B', email: 'b@b.dev', password: 'password123' });
  adminB = b.body.accessToken;
  const c = await request(ctx.app).post('/v1/clusters').set(auth(adminA)).send({ name: 'prod-eks', provider: 'aws', region: 'ap-south-1' });
  clusterA = c.body.id;
});

afterAll(async () => {
  await ctx.c.close();
  await rm('./.test-reports', { recursive: true, force: true });
});

describe('auth', () => {
  it('signup returned a JWT and admin role', async () => {
    expect(adminA).toMatch(/^ey/);
    const me = await request(ctx.app).get('/v1/users').set(auth(adminA));
    expect(me.body.items).toEqual([expect.objectContaining({ email: 'a@a.dev', role: 'admin' })]); // email lower-cased
  });
  it('login is case-insensitive on email and rejects wrong password with the same message', async () => {
    expect((await request(ctx.app).post('/v1/auth/login').send({ email: 'a@A.dev', password: 'password123' })).status).toBe(200);
    const bad = await request(ctx.app).post('/v1/auth/login').send({ email: 'a@a.dev', password: 'nope' });
    const ghost = await request(ctx.app).post('/v1/auth/login').send({ email: 'ghost@a.dev', password: 'nope' });
    expect([bad.status, ghost.status]).toEqual([401, 401]);
    expect(bad.body.error.message).toBe(ghost.body.error.message);
  });
  it('duplicate signup email -> 409', async () => {
    const r = await request(ctx.app).post('/v1/auth/signup').send({ tenantName: 'Dup', email: 'a@a.dev', password: 'password123' });
    expect(r.status).toBe(409);
  });
  it('validation errors list every failing field', async () => {
    const r = await request(ctx.app).post('/v1/auth/signup').send({ tenantName: 'x', email: 'nope', password: '1' });
    expect(r.status).toBe(400);
    expect(r.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['body.email', 'body.password', 'body.tenantName']);
  });
  it('rejects missing / tampered tokens', async () => {
    expect((await request(ctx.app).get('/v1/clusters')).status).toBe(401);
    expect((await request(ctx.app).get('/v1/clusters').set(auth(adminA + 'x'))).status).toBe(401);
  });
  it('malformed JSON -> 400 INVALID_JSON', async () => {
    const r = await request(ctx.app).post('/v1/auth/login').set('content-type', 'application/json').send('{bad');
    expect(r.body.error.code).toBe('INVALID_JSON');
  });
});

describe('RBAC', () => {
  it('admin can invite a member; member cannot create clusters or reports', async () => {
    const inv = await request(ctx.app).post('/v1/users').set(auth(adminA)).send({ email: 'm@a.dev', password: 'password123' });
    expect(inv.status).toBe(201);
    expect(inv.body.role).toBe('member');
    const m = (await request(ctx.app).post('/v1/auth/login').send({ email: 'm@a.dev', password: 'password123' })).body.accessToken;
    expect((await request(ctx.app).get('/v1/clusters').set(auth(m))).status).toBe(200);
    expect((await request(ctx.app).post('/v1/clusters').set(auth(m)).send({ name: 'x1', provider: 'aws', region: 'r1' })).status).toBe(403);
    expect((await request(ctx.app).post('/v1/reports/costs').set(auth(m)).send({ from: '2026-01-01', to: '2026-01-31' })).status).toBe(403);
  });
});

describe('multi-tenancy isolation', () => {
  it('tenant B cannot list or read tenant A clusters', async () => {
    const list = await request(ctx.app).get('/v1/clusters').set(auth(adminB));
    expect(list.body.items).toEqual([]);
    expect((await request(ctx.app).get(`/v1/clusters/${clusterA}`).set(auth(adminB))).status).toBe(404);
    expect((await request(ctx.app).get(`/v1/clusters/${clusterA}`).set(auth(adminA))).status).toBe(200);
  });
  it('tenant B cannot ingest against tenant A cluster', async () => {
    const r = await request(ctx.app).post('/v1/metrics').set(auth(adminB))
      .send({ records: [{ clusterId: clusterA, namespace: 'x', usageDate: '2026-11-01', cpuCoreHours: 1, memoryGbHours: 1 }] });
    expect(r.status).toBe(422);
    expect(r.body.error.details.unknown).toEqual([clusterA]);
  });
  it('same cluster name is allowed in two tenants but not twice in one', async () => {
    expect((await request(ctx.app).post('/v1/clusters').set(auth(adminB)).send({ name: 'prod-eks', provider: 'gcp', region: 'us-east1' })).status).toBe(201);
    expect((await request(ctx.app).post('/v1/clusters').set(auth(adminA)).send({ name: 'prod-eks', provider: 'aws', region: 'us-east-1' })).status).toBe(409);
  });
  it('RLS at the database level: no tenant set -> 0 rows; wrong tenant_id on insert -> rejected', async () => {
    const db = ctx.c.db; // app_user connection
    expect((await db.query('SELECT * FROM clusters')).rowCount).toBe(0);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantA]);
      const bTenant = (await ctx.c.adminDb.query(`SELECT id FROM tenants WHERE name = 'Tenant B'`)).rows[0].id;
      await expect(
        client.query(`INSERT INTO clusters (tenant_id, name, provider, region) VALUES ($1, 'sneaky', 'aws', 'r')`, [bTenant]),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

describe('ingest -> worker -> costs (event-driven flow)', () => {
  const rec = (ns: string, day: string, cpu: number, mem: number) => ({ clusterId: clusterA, namespace: ns, usageDate: day, cpuCoreHours: cpu, memoryGbHours: mem });

  beforeAll(async () => {
    const { startConsumers } = await import('../../src/worker/consumers.js');
    await startConsumers(ctx.c);
  });

  it('accepts with 202, archives raw events, and the worker prices them (aws: cpu 0.04, mem 0.005)', async () => {
    const r = await request(ctx.app).post('/v1/metrics').set(auth(adminA))
      .send({ records: [rec('payments', '2026-11-01', 100, 400), rec('payments', '2026-11-02', 50, 200), rec('search', '2026-11-01', 10, 40)] });
    expect(r.status).toBe(202);
    expect(r.body.accepted).toBe(3);
    await ctx.bus.drain();

    const s = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query({ from: '2026-11-01', to: '2026-11-30' });
    expect(s.status).toBe(200);
    // payments: (150*0.04)+(600*0.005)=6+3=9 ; search: 0.4+0.2=0.6
    expect(s.body.rows).toEqual([
      { key: 'payments', label: 'payments', costUsd: 9, cpuCoreHours: 150, memoryGbHours: 600 },
      { key: 'search', label: 'search', costUsd: 0.6, cpuCoreHours: 10, memoryGbHours: 40 },
    ]);
    expect(s.body.totalCostUsd).toBe(9.6);
    expect(s.headers['x-cache']).toBe('MISS');

    const raw = await request(ctx.app).get('/v1/raw-events').set(auth(adminA));
    expect(raw.body.items).toHaveLength(3);
    expect(ctx.bus.published.filter((p) => p.topic === 'costs.updated')).toHaveLength(3);
  });

  it('second identical query is served from Redis; new data invalidates the cache', async () => {
    const q = { from: '2026-11-01', to: '2026-11-30' };
    const hit = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query(q);
    expect(hit.headers['x-cache']).toBe('HIT');
    expect(hit.body.cached).toBe(true);

    await request(ctx.app).post('/v1/metrics').set(auth(adminA)).send({ records: [rec('search', '2026-11-03', 10, 40)] });
    await ctx.bus.drain();
    const after = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query(q);
    expect(after.headers['x-cache']).toBe('MISS');
    expect(after.body.totalCostUsd).toBe(10.2);
  });

  it('groupBy=day and groupBy=cluster', async () => {
    const day = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query({ from: '2026-11-01', to: '2026-11-30', groupBy: 'day' });
    expect(day.body.rows.map((r: { key: string }) => r.key)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    const cl = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query({ from: '2026-11-01', to: '2026-11-30', groupBy: 'cluster' });
    expect(cl.body.rows).toEqual([expect.objectContaining({ key: clusterA, label: 'prod-eks', costUsd: 10.2 })]);
  });

  it('top-namespaces uses RANK() and share of total', async () => {
    const r = await request(ctx.app).get('/v1/costs/top-namespaces').set(auth(adminA)).query({ from: '2026-11-01', to: '2026-11-30', limit: 1 });
    expect(r.body.items).toEqual([{ rank: 1, namespace: 'payments', costUsd: 9, pctOfTotal: 88.24 }]);
  });

  it('Idempotency-Key: replay returns same response without new events; different body -> 422', async () => {
    const body = { records: [rec('checkout', '2026-11-05', 1, 1)] };
    const first = await request(ctx.app).post('/v1/metrics').set(auth(adminA)).set('Idempotency-Key', 'order-batch-0001').send(body);
    const second = await request(ctx.app).post('/v1/metrics').set(auth(adminA)).set('Idempotency-Key', 'order-batch-0001').send(body);
    expect(second.status).toBe(202);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replayed']).toBe('true');
    const mismatch = await request(ctx.app).post('/v1/metrics').set(auth(adminA)).set('Idempotency-Key', 'order-batch-0001').send({ records: [rec('checkout', '2026-11-05', 2, 1)] });
    expect(mismatch.status).toBe(422);
    await ctx.bus.drain();
    const rows = await ctx.c.adminDb.query(`SELECT count(*)::int AS n FROM cost_records WHERE namespace = 'checkout'`);
    expect(rows.rows[0].n).toBe(1);
  });

  it('reports: writes a CSV to storage', async () => {
    const r = await request(ctx.app).post('/v1/reports/costs').set(auth(adminA)).send({ from: '2026-11-01', to: '2026-11-30' });
    expect(r.status).toBe(201);
    const csv = await readFile(new URL(r.body.location), 'utf8');
    expect(csv.split('\n')[0]).toBe('namespace,cost_usd,cpu_core_hours,memory_gb_hours');
    expect(csv).toContain('payments,9,150,600');
  });

  it('query validation rejects from > to', async () => {
    const r = await request(ctx.app).get('/v1/costs/summary').set(auth(adminA)).query({ from: '2026-12-01', to: '2026-11-01' });
    expect(r.status).toBe(400);
  });
});

describe('ops endpoints', () => {
  it('health, readiness, metrics, openapi', async () => {
    expect((await request(ctx.app).get('/health/live')).body.status).toBe('ok');
    expect((await request(ctx.app).get('/health/ready')).body).toEqual({ status: 'ready', db: 'up', redis: 'up' });
    const m = await request(ctx.app).get('/metrics');
    expect(m.text).toContain('http_request_duration_seconds_bucket');
    expect(m.text).toContain('worker_events_processed_total{outcome="success"}');
    const doc = (await request(ctx.app).get('/openapi.json')).body;
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/v1/auth/signup', '/v1/metrics', '/v1/costs/summary', '/v1/clusters/{id}']));
    expect((await request(ctx.app).get('/nope')).status).toBe(404);
  });
  it('echoes X-Request-Id for tracing', async () => {
    const r = await request(ctx.app).get('/health/live').set('X-Request-Id', 'trace-123');
    expect(r.headers['x-request-id']).toBe('trace-123');
  });
});
