"""
TOPIC: Multi-tenancy with PostgreSQL Row-Level Security (RLS).
Mirrors: apps/backend/src/db/pool.ts (withTenant) and src/db/migrations/001_init.sql

Every tenant query runs inside a transaction that sets app.tenant_id.
The database then hides every row that belongs to another tenant, even if the
SQL has no WHERE tenant_id = ... clause.

Needs the local database from the TypeScript project (migrations applied):
  DATABASE_URL=postgres://app_user:app_user@localhost:5432/costtracker
"""

import os

import psycopg

APP_URL = os.environ.get("DATABASE_URL", "postgres://app_user:app_user@localhost:5432/costtracker")


def with_tenant(conn: psycopg.Connection, tenant_id: str, fn):
    """Run fn(conn) in one transaction where only tenant_id's rows are visible."""
    with conn.transaction():
        # third argument true = "local": the setting ends with the transaction, so pooled
        # connections never keep one tenant's id for the next request
        conn.execute("SELECT set_config('app.tenant_id', %s, true)", (tenant_id,))
        return fn(conn)


def list_clusters(conn: psycopg.Connection, tenant_id: str) -> list[str]:
    return with_tenant(conn, tenant_id, lambda c: [r[0] for r in c.execute("SELECT name FROM clusters ORDER BY name")])


if __name__ == "__main__":
    with psycopg.connect(APP_URL) as conn:
        print("no tenant set -> rows visible:", conn.execute("SELECT count(*) FROM clusters").fetchone()[0])
