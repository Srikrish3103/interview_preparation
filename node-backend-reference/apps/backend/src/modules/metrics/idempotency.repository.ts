/**
 * TOPIC: Idempotent POST with an Idempotency-Key header (like Stripe's API).
 *  same key + same body      -> replay stored response (no second side effect)
 *  same key + different body -> 422 (client bug)
 */
import { withTenant, type Db } from '../../db/pool.js';

export interface StoredResponse {
  requestHash: string;
  statusCode: number;
  response: unknown;
}

export class IdempotencyRepository {
  constructor(private readonly db: Db) {}

  find(tenantId: string, key: string): Promise<StoredResponse | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<{ request_hash: string; status_code: number; response: unknown }>(
        'SELECT request_hash, status_code, response FROM idempotency_keys WHERE key = $1',
        [key],
      );
      const r = rows[0];
      return r ? { requestHash: r.request_hash, statusCode: r.status_code, response: r.response } : null;
    });
  }

  /** ON CONFLICT DO NOTHING: if two identical requests race, the first one wins. */
  save(tenantId: string, key: string, value: StoredResponse): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO idempotency_keys (tenant_id, key, request_hash, status_code, response)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant_id, key) DO NOTHING`,
        [tenantId, key, value.requestHash, value.statusCode, JSON.stringify(value.response)],
      );
    });
  }
}
