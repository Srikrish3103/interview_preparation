import { describe, expect, it, vi } from 'vitest';
import { backoffDelay, withRetry } from '../../src/shared/retry.js';

describe('backoffDelay', () => {
  it('doubles each attempt (no jitter when random=0.5)', () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4].map((a) => backoffDelay(a, 100, 30_000, mid))).toEqual([100, 200, 400, 800]);
  });
  it('is capped at maxDelay', () => {
    expect(backoffDelay(20, 100, 5_000, () => 0.5)).toBe(5_000);
  });
  it('keeps jitter within +/-20%', () => {
    expect(backoffDelay(3, 100, 30_000, () => 0)).toBe(320);
    expect(backoffDelay(3, 100, 30_000, () => 1)).toBe(480);
  });
});

describe('withRetry', () => {
  const noSleep = async () => {};
  it('retries until success', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce(new Error('b')).mockResolvedValue('ok');
    await expect(withRetry(fn, { maxAttempts: 5, baseDelayMs: 1, sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('gives up after maxAttempts and throws the last error', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('down'));
    await expect(withRetry(fn, { maxAttempts: 3, baseDelayMs: 1, sleep: noSleep })).rejects.toThrow('down');
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('stops immediately when shouldRetry is false', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('bad request'));
    await expect(withRetry(fn, { maxAttempts: 5, baseDelayMs: 1, sleep: noSleep, shouldRetry: () => false })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('reports each retry with growing delays', async () => {
    const delays: number[] = [];
    const fn = vi.fn().mockRejectedValue(new Error('x'));
    await withRetry(fn, { maxAttempts: 4, baseDelayMs: 10, sleep: noSleep, random: () => 0.5, onRetry: (_e, _a, d) => delays.push(d) }).catch(() => {});
    expect(delays).toEqual([10, 20, 40]);
  });
});
