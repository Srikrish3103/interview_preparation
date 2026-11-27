import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backoffDelay, withRetry } from '../01-retry-backoff.ts';
import { CircuitBreaker, CircuitOpenError } from '../02-circuit-breaker.ts';
import { handler } from '../10-lambda-sqs-handler.ts';
import { hashPassword, checkPassword, issueToken, verifyToken, SignupBody } from '../11-validation-jwt-auth.ts';

test('backoff doubles and is capped', () => {
  const noJitter = () => 0.5;
  assert.equal(backoffDelay(1, 200, 30_000, noJitter), 200);
  assert.equal(backoffDelay(2, 200, 30_000, noJitter), 400);
  assert.equal(backoffDelay(3, 200, 30_000, noJitter), 800);
  assert.equal(backoffDelay(20, 200, 30_000, noJitter), 30_000);
});

test('withRetry succeeds after transient failures', async () => {
  const calls: number[] = [];
  const result = await withRetry(async (attempt) => {
    calls.push(attempt);
    if (attempt < 3) throw new Error('timeout');
    return 'ok';
  }, { maxAttempts: 5, baseMs: 1, sleep: async () => {} });
  assert.equal(result, 'ok');
  assert.deepEqual(calls, [1, 2, 3]);
});

test('withRetry stops on a non-retryable error', async () => {
  const calls: number[] = [];
  await assert.rejects(withRetry(async (a) => { calls.push(a); throw new Error('bad'); },
    { maxAttempts: 5, baseMs: 1, shouldRetry: () => false, sleep: async () => {} }));
  assert.deepEqual(calls, [1]);
});

test('circuit opens after threshold, then half-opens after cooldown', async () => {
  let now = 0;
  const cb = new CircuitBreaker(2, 10_000, () => now);
  const broken = async () => { throw new Error('down'); };
  await assert.rejects(cb.call(broken));
  await assert.rejects(cb.call(broken));
  assert.equal(cb.currentState, 'OPEN');
  await assert.rejects(cb.call(async () => 'never'), CircuitOpenError);
  now = 11_000;
  assert.equal(cb.currentState, 'HALF_OPEN');
  assert.equal(await cb.call(async () => 'recovered'), 'recovered');
  assert.equal(cb.currentState, 'CLOSED');
});

test('lambda handler returns only the failed message ids', async () => {
  const result = await handler({ Records: [
    { messageId: 'm1', body: JSON.stringify({ tenantId: 't1' }) },
    { messageId: 'm2', body: '{not json' },
    { messageId: 'm3', body: JSON.stringify({ no: 'tenant' }) },
  ] });
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: 'm2' }, { itemIdentifier: 'm3' }] });
});

test('password hash and JWT round trip', async () => {
  const hash = await hashPassword('correct horse');
  assert.equal(await checkPassword('correct horse', hash), true);
  assert.equal(await checkPassword('wrong', hash), false);
  const claims = verifyToken(issueToken('u1', 't1', 'admin'));
  assert.equal(claims.sub, 'u1');
  assert.equal(claims.tid, 't1');
});

test('signup validation rejects bad email and short password, normalises email', () => {
  assert.equal(SignupBody.safeParse({ tenantName: 'Acme', email: 'nope', password: 'short' }).success, false);
  const ok = SignupBody.parse({ tenantName: 'Acme', email: '  Ops@Example.COM ', password: 'longenough' });
  assert.equal(ok.email, 'ops@example.com');
});
