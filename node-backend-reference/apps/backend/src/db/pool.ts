/**
 * TOPIC: Connection pooling + tenant-scoped transactions.
 *
 * adminPool -> table owner. Used ONLY for migrations and auth (login must find a user
 *              before we know the tenant). RLS is bypassed here, so keep its use tiny.
 * appPool   -> app_user. Every tenant query goes through withTenant(), which sets
 *              app.tenant_id for the duration of ONE transaction (SET LOCAL semantics).
 */
import pg from 'pg';

// Return numeric/bigint as JS numbers (fine for this app's value ranges).
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(20, (v) => Number(v)); // int8
pg.types.setTypeParser(1082, (v) => v); // date -> keep 'YYYY-MM-DD' string

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string, max = 10): Db {
  return new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
}

export async function transaction<T>(pool: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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

/** Run fn inside a transaction where RLS only exposes `tenantId`'s rows. */
export function withTenant<T>(pool: Db, tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(pool, async (tx) => {
    // is_local = true -> setting disappears at COMMIT/ROLLBACK, so pooled connections never leak a tenant.
    await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return fn(tx);
  });
}
