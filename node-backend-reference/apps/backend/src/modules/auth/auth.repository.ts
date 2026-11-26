/**
 * Auth needs to look up a user BEFORE the tenant is known, so it uses the admin pool (owner -> no RLS).
 * This is the ONLY repository allowed to use adminPool. Keep it small and well-tested.
 */
import { transaction, type Db } from '../../db/pool.js';

export interface UserRow {
  id: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  role: 'admin' | 'member';
}

export class AuthRepository {
  constructor(private readonly adminPool: Db) {}

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const { rows } = await this.adminPool.query<UserRow>(
      'SELECT id, tenant_id, email, password_hash, role FROM users WHERE lower(email) = lower($1)',
      [email],
    );
    return rows[0] ?? null;
  }

  /** Tenant + first admin user are created atomically: both or neither. */
  async createTenantWithAdmin(tenantName: string, email: string, passwordHash: string): Promise<UserRow> {
    return transaction(this.adminPool, async (tx) => {
      const t = await tx.query<{ id: string }>('INSERT INTO tenants (name) VALUES ($1) RETURNING id', [tenantName]);
      const u = await tx.query<UserRow>(
        `INSERT INTO users (tenant_id, email, password_hash, role)
         VALUES ($1, $2, $3, 'admin') RETURNING id, tenant_id, email, password_hash, role`,
        [t.rows[0]!.id, email, passwordHash],
      );
      return u.rows[0]!;
    });
  }
}
