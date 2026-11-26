import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { deterministicId } from '../../src/shared/ids.js';
import { InMemoryBus } from '../../src/messaging/memory-bus.js';
import { SummaryQuery } from '../../src/modules/costs/costs.schemas.js';
import { IngestBody } from '../../src/modules/metrics/metrics.schemas.js';

describe('loadEnv', () => {
  const base = { JWT_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://a@b/c', DATABASE_ADMIN_URL: 'postgres://a@b/c' };
  it('applies defaults and coerces numbers', () => {
    const env = loadEnv({ ...base, PORT: '8080' });
    expect(env.PORT).toBe(8080);
    expect(env.MESSAGE_BUS).toBe('memory');
  });
  it('derives DB URLs from DB_* vars (AWS Secrets Manager style)', () => {
    const env = loadEnv({ JWT_SECRET: 'x'.repeat(32), DB_HOST: 'db.aws', DB_PASSWORD: 'p@ss/word', DB_USER: 'postgres' });
    expect(env.DATABASE_ADMIN_URL).toBe('postgres://postgres:p%40ss%2Fword@db.aws:5432/costtracker');
    expect(env.DATABASE_URL).toBe('postgres://app_user:app_user@db.aws:5432/costtracker');
  });
  it('fails fast with a readable message', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });
});

describe('deterministicId', () => {
  it('is stable, uuid-shaped, and input-sensitive', () => {
    const a = deterministicId('t1', 'key', '0');
    expect(a).toBe(deterministicId('t1', 'key', '0'));
    expect(a).not.toBe(deterministicId('t1', 'key', '1'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('InMemoryBus', () => {
  it('delivers asynchronously and drain() waits for handlers', async () => {
    const bus = new InMemoryBus();
    const seen: string[] = [];
    await bus.subscribe('t', async (e) => { seen.push(e.eventId); });
    await bus.publish('t', { eventId: '1', type: 't', tenantId: 'x', occurredAt: '', payload: {} });
    expect(seen).toEqual([]); // not yet: publish does not run handlers inline
    await bus.drain();
    expect(seen).toEqual(['1']);
  });
});

describe('schemas', () => {
  it('rejects from > to and bad groupBy', () => {
    expect(SummaryQuery.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    expect(SummaryQuery.safeParse({ from: '2026-01-01', to: '2026-01-31', groupBy: 'drop table' }).success).toBe(false);
    expect(SummaryQuery.parse({ from: '2026-01-01', to: '2026-01-31' }).groupBy).toBe('namespace');
  });
  it('caps a batch at 500 records and rejects negative usage', () => {
    const rec = { clusterId: '00000000-0000-4000-8000-000000000000', namespace: 'a', usageDate: '2026-01-01', cpuCoreHours: 1, memoryGbHours: 1 };
    expect(IngestBody.safeParse({ records: Array(501).fill(rec) }).success).toBe(false);
    expect(IngestBody.safeParse({ records: [{ ...rec, cpuCoreHours: -1 }] }).success).toBe(false);
    expect(IngestBody.parse({ records: [rec] }).source).toBe('k8s-agent');
  });
});
