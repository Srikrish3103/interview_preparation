/**
 * TOPIC: Repository pattern (Single Responsibility: only SQL lives here).
 * Notice: no "WHERE tenant_id = ..." anywhere — RLS + withTenant() does the isolation.
 * (We still pass tenant_id on INSERT; the RLS WITH CHECK rejects a mismatching value.)
 */
import { withTenant, type Db, type Tx } from '../../db/pool.js';
import type { ClusterDto } from './clusters.schemas.js';

interface ClusterRow {
  id: string;
  name: string;
  provider: ClusterDto['provider'];
  region: string;
  created_at: Date;
}

const toDto = (r: ClusterRow): ClusterDto => ({
  id: r.id,
  name: r.name,
  provider: r.provider,
  region: r.region,
  createdAt: r.created_at.toISOString(),
});

export class ClustersRepository {
  constructor(private readonly db: Db) {}

  list(tenantId: string): Promise<ClusterDto[]> {
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<ClusterRow>('SELECT id, name, provider, region, created_at FROM clusters ORDER BY name');
      return rows.map(toDto);
    });
  }

  findById(tenantId: string, id: string): Promise<ClusterDto | null> {
    return withTenant(this.db, tenantId, (tx) => ClustersRepository.findByIdTx(tx, id));
  }

  static async findByIdTx(tx: Tx, id: string): Promise<ClusterDto | null> {
    const { rows } = await tx.query<ClusterRow>('SELECT id, name, provider, region, created_at FROM clusters WHERE id = $1', [id]);
    return rows[0] ? toDto(rows[0]) : null;
  }

  /** Returns the subset of ids that exist for this tenant (one round-trip using = ANY($1)). */
  existingIds(tenantId: string, ids: string[]): Promise<Set<string>> {
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<{ id: string }>('SELECT id FROM clusters WHERE id = ANY($1::uuid[])', [ids]);
      return new Set(rows.map((r) => r.id));
    });
  }

  create(tenantId: string, input: { name: string; provider: string; region: string }): Promise<ClusterDto> {
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<ClusterRow>(
        `INSERT INTO clusters (tenant_id, name, provider, region) VALUES ($1, $2, $3, $4)
         RETURNING id, name, provider, region, created_at`,
        [tenantId, input.name, input.provider, input.region],
      );
      return toDto(rows[0]!);
    });
  }
}
