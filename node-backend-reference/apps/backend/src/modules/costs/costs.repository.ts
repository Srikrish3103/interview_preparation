/**
 * TOPIC: SQL aggregation + query optimisation.
 * - groupBy is mapped through a WHITELIST to a SQL expression -> no SQL injection via query params.
 * - Values are always bound parameters ($1, $2).
 * - Run `EXPLAIN ANALYZE` on these in psql to see cost_records_tenant_date_idx being used.
 */
import { withTenant, type Db } from '../../db/pool.js';
import type { GroupBy, SummaryRowDto } from './costs.schemas.js';

const GROUPS: Record<GroupBy, { key: string; label: string; join: string; order: string }> = {
  namespace: { key: 'cr.namespace', label: 'cr.namespace', join: '', order: 'cost_usd DESC' },
  cluster: { key: 'c.id::text', label: 'c.name', join: 'JOIN clusters c ON c.id = cr.cluster_id', order: 'cost_usd DESC' },
  day: { key: "to_char(cr.usage_date, 'YYYY-MM-DD')", label: "to_char(cr.usage_date, 'YYYY-MM-DD')", join: '', order: 'key ASC' },
};

export class CostsRepository {
  constructor(private readonly db: Db) {}

  summary(tenantId: string, from: string, to: string, groupBy: GroupBy): Promise<SummaryRowDto[]> {
    const g = GROUPS[groupBy];
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<{ key: string; label: string; cost_usd: number; cpu: number; mem: number }>(
        `SELECT ${g.key} AS key, ${g.label} AS label,
                SUM(cr.cost_usd)        AS cost_usd,
                SUM(cr.cpu_core_hours)  AS cpu,
                SUM(cr.memory_gb_hours) AS mem
           FROM cost_records cr ${g.join}
          WHERE cr.usage_date BETWEEN $1 AND $2
          GROUP BY 1, 2
          ORDER BY ${g.order}`,
        [from, to],
      );
      return rows.map((r) => ({
        key: r.key,
        label: r.label,
        costUsd: round(r.cost_usd),
        cpuCoreHours: round(r.cpu),
        memoryGbHours: round(r.mem),
      }));
    });
  }

  /** Window functions: RANK() and share-of-total without a second query. */
  topNamespaces(tenantId: string, from: string, to: string, limit: number) {
    return withTenant(this.db, tenantId, async (tx) => {
      const { rows } = await tx.query<{ rank: number; namespace: string; cost_usd: number; pct: number }>(
        `SELECT * FROM (
           SELECT RANK() OVER (ORDER BY SUM(cost_usd) DESC)::int              AS rank,
                  namespace,
                  SUM(cost_usd)                                               AS cost_usd,
                  100.0 * SUM(cost_usd) / NULLIF(SUM(SUM(cost_usd)) OVER (), 0) AS pct
             FROM cost_records
            WHERE usage_date BETWEEN $1 AND $2
            GROUP BY namespace
         ) ranked
         WHERE rank <= $3
         ORDER BY rank, namespace`,
        [from, to, limit],
      );
      return rows.map((r) => ({ rank: r.rank, namespace: r.namespace, costUsd: round(r.cost_usd), pctOfTotal: round(r.pct, 2) }));
    });
  }
}

const round = (n: number, dp = 4) => Math.round(Number(n) * 10 ** dp) / 10 ** dp;
