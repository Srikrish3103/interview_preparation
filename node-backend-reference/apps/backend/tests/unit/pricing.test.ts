import { describe, expect, it, vi } from 'vitest';
import { computeCost, FallbackPricing, HttpPricingClient, StaticPricing } from '../../src/integrations/pricing.js';
import { CircuitBreaker } from '../../src/shared/circuit-breaker.js';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('computeCost', () => {
  it('cpu*rate + mem*rate, rounded to 6dp', () => {
    expect(computeCost(48, 192, { cpuPerCoreHour: 0.04, memoryPerGbHour: 0.005, source: 't' })).toBe(2.88);
    expect(computeCost(1, 1, { cpuPerCoreHour: 0.0000004, memoryPerGbHour: 0, source: 't' })).toBe(0);
  });
});

describe('StaticPricing', () => {
  it('returns provider rates and falls back to aws for unknown providers', async () => {
    const p = new StaticPricing();
    expect(await p.getRates('gcp')).toMatchObject({ cpuPerCoreHour: 0.033, source: 'static' });
    expect(await p.getRates('ibm')).toMatchObject({ cpuPerCoreHour: 0.04 });
  });
});

describe('HttpPricingClient', () => {
  it('retries 5xx then succeeds', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(200, { cpu: 0.05, memory: 0.006 }));
    const client = new HttpPricingClient('http://pricing', 1000, new CircuitBreaker(), fetchFn as unknown as typeof fetch);
    await expect(client.getRates('aws', 'ap-south-1')).resolves.toEqual({ cpuPerCoreHour: 0.05, memoryPerGbHour: 0.006, source: 'api' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(String(fetchFn.mock.calls[0]![0])).toBe('http://pricing/rates?provider=aws&region=ap-south-1');
  });
  it('does NOT retry 4xx', async () => {
    const fetchFn = vi.fn().mockResolvedValue(json(400, {}));
    const client = new HttpPricingClient('http://pricing', 1000, new CircuitBreaker(), fetchFn as unknown as typeof fetch);
    await expect(client.getRates('aws', 'x')).rejects.toThrow('rejected');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
  it('treats network errors/timeouts as transient (3 attempts)', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const client = new HttpPricingClient('http://pricing', 1000, new CircuitBreaker(10), fetchFn as unknown as typeof fetch);
    await expect(client.getRates('aws', 'x')).rejects.toThrow('unreachable');
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe('FallbackPricing', () => {
  it('uses fallback when primary fails and reports it', async () => {
    const onFallback = vi.fn();
    const p = new FallbackPricing({ getRates: () => Promise.reject(new Error('down')) }, new StaticPricing(), onFallback);
    expect((await p.getRates('aws', 'x')).source).toBe('static');
    expect(onFallback).toHaveBeenCalledOnce();
  });
});
