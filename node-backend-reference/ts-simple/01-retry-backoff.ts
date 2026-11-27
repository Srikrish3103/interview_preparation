/**
 * TOPIC: Retry with exponential backoff + jitter.
 * Mirrors: apps/backend/src/shared/retry.ts
 *
 * Wait longer after each failure (200 ms, 400 ms, 800 ms ...) with a little randomness,
 * so many clients do not all retry at the same moment.
 */

export function backoffDelay(attempt: number, baseMs: number, maxMs = 30_000, rand = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** (attempt - 1));
  const jitter = exp * 0.2 * (rand() * 2 - 1); // +/-20%
  return Math.max(0, Math.round(exp + jitter));
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { maxAttempts: number; baseMs: number; shouldRetry?: (err: unknown) => boolean; sleep?: (ms: number) => Promise<void> },
): Promise<T> {
  const shouldRetry = opts.shouldRetry ?? (() => true);
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let lastError: unknown;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (!shouldRetry(err) || attempt === opts.maxAttempts) break;
      await sleep(backoffDelay(attempt, opts.baseMs));
    }
  }
  throw lastError;
}
