/**
 * TOPIC: Retries with exponential backoff + jitter.
 * delay(attempt) = min(maxDelay, baseDelay * 2^(attempt-1)) +/- random jitter
 * Jitter stops many clients retrying at the exact same moment ("thundering herd").
 */
export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  /** Return false to stop retrying immediately (e.g. a 400 validation error will never succeed). */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function backoffDelay(attempt: number, baseDelayMs: number, maxDelayMs = 30_000, random = Math.random): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  const jitter = exp * 0.2 * (random() * 2 - 1); // +/-20%
  return Math.max(0, Math.round(exp + jitter));
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const doSleep = opts.sleep ?? sleep;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      const retryable = opts.shouldRetry ? opts.shouldRetry(err, attempt) : true;
      if (!retryable || attempt === opts.maxAttempts) break;
      const delay = backoffDelay(attempt, opts.baseDelayMs, opts.maxDelayMs, opts.random);
      opts.onRetry?.(err, attempt, delay);
      await doSleep(delay);
    }
  }
  throw lastErr;
}
