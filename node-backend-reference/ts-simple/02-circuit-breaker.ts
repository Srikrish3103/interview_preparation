/**
 * TOPIC: Circuit breaker: stop calling a service that is down.
 * Mirrors: apps/backend/src/shared/circuit-breaker.ts
 *
 *   CLOSED --(N failures)--> OPEN --(cooldown passes)--> HALF_OPEN
 *     ^                                                     |
 *     +------------- trial call succeeds -------------------+
 *                    trial call fails -> back to OPEN
 */

export class CircuitOpenError extends Error {}

export class CircuitBreaker {
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  get currentState(): string {
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.cooldownMs) this.state = 'HALF_OPEN';
    return this.state;
  }

  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (this.currentState === 'OPEN') throw new CircuitOpenError('circuit is open');
    try {
      const result = await fn();
      this.failures = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      this.failures++;
      if (this.state === 'HALF_OPEN' || this.failures >= this.failureThreshold) {
        this.state = 'OPEN';
        this.openedAt = this.now();
      }
      throw err;
    }
  }
}
