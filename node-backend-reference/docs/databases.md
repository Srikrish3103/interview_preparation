# Databases: SQL vs NoSQL, modelling, query optimisation

## Which store for what
| Data | Store | Reason |
|---|---|---|
| tenants, users, clusters, cost_records | PostgreSQL | Relations, constraints (`CHECK cost_usd >= 0`), ACID, SQL aggregation, RLS |
| raw ingested payloads | MongoDB | Schemaless, append-only, TTL index expiry, read by recency |
| cache, rate-limit counters, cache versions | Redis | In-memory, atomic `INCR`, TTL |
| CSV reports | S3 | Cheap blobs, lifecycle rules (IA after 30 d, delete after 365 d) |

## Data model (`src/db/migrations/001_init.sql`)
```
tenants 1──* users
tenants 1──* clusters 1──* cost_records   (fact table: one row per cluster/namespace/day event)
processed_events (event_id PK)            (idempotency)
idempotency_keys (tenant_id, key) PK      (API idempotency)
```
`cost_records` is a star-schema style fact table (measures: cpu_core_hours, memory_gb_hours, cost_usd; dimensions: tenant, cluster, namespace, date) — same idea as your Snowflake fact/dimension work.

## Query optimisation — measured on this repo
Data: **475,300** rows in `cost_records` (20 tenants), query = last 30 days by namespace for one tenant (2,138 matching rows).

| | Plan | Execution time |
|---|---|---|
| Without index | Parallel Seq Scan, 157,721 rows removed by filter per worker | **43.4 ms** |
| With `(tenant_id, usage_date) INCLUDE (cost_usd, namespace, cluster_id)` | Index Only Scan, Heap Fetches: 0 | **0.8 ms** (~54× faster) |

Reproduce:
```sql
SET ROLE app_user;
BEGIN; SELECT set_config('app.tenant_id', '<tenant uuid>', true);
EXPLAIN (ANALYZE, BUFFERS) SELECT namespace, SUM(cost_usd) FROM cost_records
 WHERE usage_date BETWEEN current_date - 30 AND current_date GROUP BY 1 ORDER BY 2 DESC;
COMMIT;
```
Rules used:
1. Leading index column = equality filter (`tenant_id`), then range (`usage_date`).
2. `INCLUDE` the selected columns → **index-only scan** (no table lookups).
3. `= ANY($1::uuid[])` instead of N queries (`clusters.repository.ts → existingIds`).
4. Window functions (`RANK() OVER`, `SUM(SUM(x)) OVER ()`) instead of a second query (`costs.repository.ts → topNamespaces`).
5. Always bound parameters; whitelist anything that becomes SQL text (`GROUPS` map).

## Next steps at scale
- Partition `cost_records` by month (`PARTITION BY RANGE (usage_date)`), drop old partitions instead of `DELETE`.
- Daily rollup table updated by the worker for dashboards; raw rows only for drill-down.
- Read replica for reports.
- ORM option: Prisma or Drizzle on top of the same schema; this repo uses raw `pg` so every query is visible while learning.

## MongoDB modelling notes (`modules/raw-events/raw-event-store.ts`)
- Compound index `{tenantId: 1, receivedAt: -1}` matches the only query (tenant, newest first).
- Unique index on `eventId` + `updateOne(..., {$setOnInsert}, {upsert: true})` = idempotent write.
- TTL index `expireAfterSeconds: 2592000` deletes after 30 days.
