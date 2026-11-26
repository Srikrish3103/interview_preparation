/** Lambda handler contract: only failed records are reported back to SQS. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/container.js', () => ({
  buildContainer: vi.fn(async () => ({ logger: { error: vi.fn(), child: vi.fn() } })),
}));
vi.mock('../../src/config/env.js', () => ({ loadEnv: () => ({}) }));
vi.mock('../../src/worker/metrics-handler.js', () => ({
  PermanentError: class extends Error {},
  processUsageEvent: vi.fn(async (_deps: unknown, e: { eventId: string }) => {
    if (e.eventId === 'bad') throw new Error('boom');
    return 'success';
  }),
}));

const { handler } = await import('../../src/lambda/sqs-handler.js');

describe('lambda sqs handler', () => {
  it('returns batchItemFailures for failed + unparsable records only', async () => {
    const rec = (messageId: string, body: string) => ({ messageId, body }) as never;
    const res = await handler({
      Records: [rec('m1', JSON.stringify({ eventId: 'ok' })), rec('m2', JSON.stringify({ eventId: 'bad' })), rec('m3', '{not json')],
    });
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: 'm2' }, { itemIdentifier: 'm3' }]);
  });
});
