/**
 * TOPIC: Integrating a 3rd-party service safely.
 *   timeout (AbortSignal.timeout) + retry with backoff (only on transient errors)
 *   + circuit breaker + fallback to a static price list.
 * Composite/Decorator pattern: FallbackPricing wraps any two PricingProviders.
 */
import { CircuitBreaker } from '../shared/circuit-breaker.js';
import { TransientError } from '../shared/errors.js';
import { withRetry } from '../shared/retry.js';

export interface Rates {
  cpuPerCoreHour: number;
  memoryPerGbHour: number;
  source: string;
}

export interface PricingProvider {
  getRates(provider: string, region: string): Promise<Rates>;
}

/** On-demand list prices (approximate, USD) — used when the external API is unavailable. */
const STATIC_RATES: Record<string, { cpu: number; mem: number }> = {
  aws: { cpu: 0.04, mem: 0.005 },
  gcp: { cpu: 0.033, mem: 0.0045 },
  azure: { cpu: 0.038, mem: 0.0052 },
  onprem: { cpu: 0.02, mem: 0.0025 },
};

export class StaticPricing implements PricingProvider {
  async getRates(provider: string): Promise<Rates> {
    const r = STATIC_RATES[provider] ?? STATIC_RATES.aws!;
    return { cpuPerCoreHour: r.cpu, memoryPerGbHour: r.mem, source: 'static' };
  }
}

export class HttpPricingClient implements PricingProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly breaker = new CircuitBreaker(3, 30_000),
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  getRates(provider: string, region: string): Promise<Rates> {
    return this.breaker.exec(() =>
      withRetry(
        async () => {
          let res: Response;
          try {
            const url = `${this.baseUrl}/rates?provider=${encodeURIComponent(provider)}&region=${encodeURIComponent(region)}`;
            res = await this.fetchFn(url, { signal: AbortSignal.timeout(this.timeoutMs) });
          } catch (err) {
            throw new TransientError('pricing API unreachable', err); // network error / timeout
          }
          if (res.status >= 500 || res.status === 429) throw new TransientError(`pricing API ${res.status}`);
          if (!res.ok) throw new Error(`pricing API rejected request: ${res.status}`); // 4xx: do not retry
          const body = (await res.json()) as { cpu: number; memory: number };
          return { cpuPerCoreHour: body.cpu, memoryPerGbHour: body.memory, source: 'api' };
        },
        { maxAttempts: 3, baseDelayMs: 100, shouldRetry: (e) => e instanceof TransientError },
      ),
    );
  }
}

export class FallbackPricing implements PricingProvider {
  constructor(
    private readonly primary: PricingProvider,
    private readonly fallback: PricingProvider,
    private readonly onFallback: (err: unknown) => void = () => {},
  ) {}
  async getRates(provider: string, region: string): Promise<Rates> {
    try {
      return await this.primary.getRates(provider, region);
    } catch (err) {
      this.onFallback(err);
      return this.fallback.getRates(provider, region);
    }
  }
}

/** Pure function = trivially unit-testable. Rounded to 6 dp to match numeric(14,6). */
export function computeCost(cpuCoreHours: number, memoryGbHours: number, rates: Rates): number {
  return Math.round((cpuCoreHours * rates.cpuPerCoreHour + memoryGbHours * rates.memoryPerGbHour) * 1e6) / 1e6;
}
