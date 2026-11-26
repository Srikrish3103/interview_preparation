import { createHash, randomUUID } from 'node:crypto';

export const newId = () => randomUUID();

/**
 * Deterministic UUID-shaped id from arbitrary input (like UUIDv5).
 * Same Idempotency-Key -> same eventId, so even racing duplicate requests are deduped by the worker.
 */
export function deterministicId(...parts: string[]): string {
  const h = createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
