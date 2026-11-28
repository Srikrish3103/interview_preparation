# TOPIC: SQL basics, tables, indexes, and tenant isolation.
# Uses SQLite (built into Python) so you can run it with zero setup.
# Every query filters by tenant_id: that is the "multi-tenancy" rule in one line.
import sqlite3

conn = sqlite3.connect(":memory:", check_same_thread=False)
conn.row_factory = sqlite3.Row
conn.executescript("""
CREATE TABLE notes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL,
    title     TEXT NOT NULL
);
CREATE INDEX idx_notes_tenant ON notes (tenant_id);
""")


def add_note(tenant_id: str, title: str) -> int:
    cur = conn.execute("INSERT INTO notes (tenant_id, title) VALUES (?, ?)", (tenant_id, title))
    conn.commit()
    return cur.lastrowid


def list_notes(tenant_id: str) -> list[dict]:
    # The WHERE clause is the tenant wall: a tenant can never read another tenant's rows.
    rows = conn.execute("SELECT id, title FROM notes WHERE tenant_id = ?", (tenant_id,)).fetchall()
    return [dict(r) for r in rows]
