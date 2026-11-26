# Runbook: API 5xx rate high

**Alarm:** `Api5xx` — more than 10 target 5xx in 5 minutes, twice.

1. Was there a deploy in the last 30 min? → roll back first, investigate after.
2. `GET /health/ready` on a task: `db: down` → RDS (connections maxed? failover?); `redis: down` → ElastiCache.
3. Logs Insights:
   ```
   fields @timestamp, requestId, tenantId, path, err.message
   | filter level >= 50 | stats count() by err.message | sort count desc
   ```
4. One tenant only? → likely bad input path we don't validate; temporarily lower its rate limit.
5. Saturation (CPU > 80%, latency up, no errors in logs)? → scale `maxCapacity`, check slow queries with `pg_stat_statements`.
6. After recovery: postmortem (see incident-response.md).
