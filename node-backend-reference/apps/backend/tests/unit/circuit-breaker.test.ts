import { describe, expect, it } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from '../../src/shared/circuit-breaker.js';

describe('CircuitBreaker', () => {
  it('opens after N failures, fails fast, half-opens after cooldown, closes on success', async () => {
    let now = 0;
    const cb = new CircuitBreaker(2, 1000, () => now);
    const fail = () => Promise.reject(new Error('down'));
    await expect(cb.exec(fail)).rejects.toThrow('down');
    expect(cb.currentState).toBe('CLOSED');
    await expect(cb.exec(fail)).rejects.toThrow('down');
    expect(cb.currentState).toBe('OPEN');

    let called = false;
    await expect(cb.exec(async () => { called = true; })).rejects.toBeInstanceOf(CircuitOpenError);
    expect(called).toBe(false);

    now = 1000;
    expect(cb.currentState).toBe('HALF_OPEN');
    await expect(cb.exec(async () => 'ok')).resolves.toBe('ok');
    expect(cb.currentState).toBe('CLOSED');
  });

  it('a failed trial call in HALF_OPEN re-opens immediately', async () => {
    let now = 0;
    const cb = new CircuitBreaker(1, 100, () => now);
    await cb.exec(() => Promise.reject(new Error('x'))).catch(() => {});
    now = 100;
    await cb.exec(() => Promise.reject(new Error('still down'))).catch(() => {});
    expect(cb.currentState).toBe('OPEN');
  });
});
