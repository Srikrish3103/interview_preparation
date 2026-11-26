/** Worker reliability: idempotency, retries, DLQ — against real Postgres + Redis. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Topics, type EventEnvelope } from '../../src/messaging/types.js';
import type { UsageRecordInput } from '../../src/modules/metrics/metrics.schemas.js';
import { createLogger } from '../../src/observability/logger.js';
import { StaticPricing, type PricingProvider } from '../../src/integrations/pricing.js';
import { TransientError } from '../../src/shared/errors.js';
import { newId } from '../../src/shared/ids.js';
import { createMetricsHandler } from '../../src/worker/metrics-handler.js';
import { createTestContext, resetDatabase, type TestContext } from '../helpers.js';

let ctx: TestContext;
let tenantId: string;
let clusterId: string;

beforeAll(async () => {
  await resetDatabase();
  ctx = await createTestContext();
  ({ tenantId } = await ctx.c.auth.signup('W', 'w@w.dev', 'password123'));
  ({ id: clusterId } = await ctx.c.clusters.create(tenantId, { name: 'c1', provider: 'aws', region: 'r' }));
});
afterAll(() => ctx.c.close());

const event = (over: Partial<UsageRecordInput> = {}): EventEnvelope<UsageRecordInput> => ({
  eventId: newId(),
  type: Topics.MetricsIngested,
  tenantId,
  occurredAt: new Date().toISOString(),
  payload: { clusterId, namespace: 'ns', usageDate: '2026-11-10', cpuCoreHours: 10, memoryGbHours: 10, ...over },
});

const handler = (pricing: PricingProvider, sleep = vi.fn(async () => {})) =>
  createMetricsHandler({ db: ctx.c.db, pricing, cache: ctx.c.cache, bus: ctx.bus, logger: createLogger('silent'), maxAttempts: 3, baseDelayMs: 10, sleep });

const countCosts = async (eventId: string) =>
  (await ctx.c.adminDb.query('SELECT count(*)::int AS n FROM cost_records WHERE event_id = $1', [eventId])).rows[0].n as number;

describe('metrics handler', () => {
  it('processes an event once even if delivered twice (at-least-once -> effectively-once)', async () => {
    const h = handler(new StaticPricing());
    const e = event();
    expect(await h(e)).toBe('success');
    expect(await h(e)).toBe('duplicate');
    expect(await countCosts(e.eventId)).toBe(1);
  });

  it('concurrent duplicate deliveries still write exactly one row', async () => {
    const h = handler(new StaticPricing());
    const e = event();
    const outcomes = await Promise.all([h(e), h(e), h(e)]);
    expect(outcomes.filter((o) => o === 'success')).toHaveLength(1);
    expect(await countCosts(e.eventId)).toBe(1);
  });

  it('retries transient failures with backoff then succeeds', async () => {
    let calls = 0;
    const flaky: PricingProvider = {
      getRates: async () => {
        if (++calls < 3) throw new TransientError('pricing timeout');
        return { cpuPerCoreHour: 0.1, memoryPerGbHour: 0.01, source: 'api' };
      },
    };
    const sleep = vi.fn(async () => {});
    const e = event();
    expect(await handler(flaky, sleep)(e)).toBe('success');
    expect(calls).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    const row = (await ctx.c.adminDb.query('SELECT cost_usd FROM cost_records WHERE event_id = $1', [e.eventId])).rows[0];
    expect(row.cost_usd).toBe(1.1); // 10*0.1 + 10*0.01
  });

  it('moves to DLQ after maxAttempts and writes nothing', async () => {
    const down: PricingProvider = { getRates: async () => { throw new TransientError('down'); } };
    const e = event();
    expect(await handler(down)(e)).toBe('dead_lettered');
    expect(await countCosts(e.eventId)).toBe(0);
    const dlq = ctx.bus.published.filter((p) => p.topic === Topics.MetricsIngestedDlq && p.event.eventId === e.eventId);
    expect(dlq).toHaveLength(1);
    expect((dlq[0]!.event.payload as { error: string }).error).toContain('down');
  });

  it('permanent errors (unknown cluster) skip retries and go straight to DLQ', async () => {
    const pricing = { getRates: vi.fn() };
    const sleep = vi.fn(async () => {});
    const e = event({ clusterId: '00000000-0000-4000-8000-000000000000' });
    expect(await handler(pricing as unknown as PricingProvider, sleep)(e)).toBe('dead_lettered');
    expect(sleep).not.toHaveBeenCalled();
    expect(pricing.getRates).not.toHaveBeenCalled();
  });

  it('an event for tenant X cannot write into tenant Y (RLS on worker writes)', async () => {
    const other = await ctx.c.auth.signup('Other', 'o@o.dev', 'password123');
    const e = { ...event(), tenantId: other.tenantId }; // cluster belongs to first tenant
    expect(await handler(new StaticPricing())(e)).toBe('dead_lettered');
  });
});
