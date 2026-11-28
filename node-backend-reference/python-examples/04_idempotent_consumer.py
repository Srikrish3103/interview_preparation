"""
TOPIC: Idempotent consumer (safe to receive the same message twice).
Mirrors: apps/backend/src/worker/metrics-handler.ts

Queues deliver at-least-once, so duplicates happen. We record each event_id in
processed_events and write the cost row in the SAME transaction. A duplicate
finds its event_id already claimed and does nothing.
"""

import psycopg

from importlib import import_module

_rls = import_module("03_tenant_isolation_rls")
with_tenant = _rls.with_tenant
APP_URL = _rls.APP_URL


def process_usage_event(conn: psycopg.Connection, event: dict, cost_usd: float) -> str:
    """Returns 'success' the first time, 'duplicate' for a repeat delivery."""
    tenant_id = event["tenantId"]
    payload = event["payload"]

    def work(c: psycopg.Connection) -> str:
        claimed = c.execute(
            "INSERT INTO processed_events (event_id, tenant_id) VALUES (%s, %s) ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
            (event["eventId"], tenant_id),
        ).fetchone()
        if claimed is None:
            return "duplicate"  # another delivery already processed this event
        c.execute(
            """INSERT INTO cost_records (tenant_id, cluster_id, namespace, usage_date,
                                         cpu_core_hours, memory_gb_hours, cost_usd, event_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
            (tenant_id, payload["clusterId"], payload["namespace"], payload["usageDate"],
             payload["cpuCoreHours"], payload["memoryGbHours"], cost_usd, event["eventId"]),
        )
        return "success"

    return with_tenant(conn, tenant_id, work)


if __name__ == "__main__":
    print("Run the tests to see duplicates handled: pytest -q tests/test_db.py")
