/**
 * TOPIC: Multi-tenancy with PostgreSQL Row-Level Security.
 * Mirrors: apps/backend/src/db/pool.ts (withTenant) and migrations/001_init.sql
 *
 * Every tenant query runs in a transaction that sets app.tenant_id. The database
 * then hides rows from other tenants, even if the SQL has no WHERE tenant_id clause.
 */

import pg from 'pg';

export const APP_URL = process.env.DATABASE_URL ?? 'postgres://app_user:app_user@localhost:5432/costtracker';

export async function withTenant<T>(pool: pg.Pool, tenantId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // third argument true = "local": the value ends with the transaction, so pooled connections never keep it
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listClusters(pool: pg.Pool, tenantId: string): Promise<string[]> {
  return withTenant(pool, tenantId, async (c) => {
    const r = await c.query<{ name: string }>('SELECT name FROM clusters ORDER BY name');
    return r.rows.map((row) => row.name);
  });
}
