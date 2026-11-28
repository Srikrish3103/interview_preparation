"""
TOPIC: MongoDB for raw, schema-less events (pymongo).
Mirrors: apps/backend/src/modules/raw-events/raw-event-store.ts

- Index {tenantId, receivedAt desc} matches the only query: "this tenant's newest events".
- Unique index on eventId + upsert = an idempotent write (saving twice changes nothing).
- TTL index deletes documents 30 days after receivedAt. No cron job needed.
- Mongo has no row-level security, so EVERY query must filter by tenantId in code.

Needs MongoDB (docker compose up mongo). NOT run in the sandbox used to build this repo.
"""

import os
from datetime import datetime, timezone

from pymongo import ASCENDING, DESCENDING, MongoClient

URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017/costtracker")


def get_collection():
    client = MongoClient(URL, serverSelectionTimeoutMS=3000)
    col = client.get_default_database()["raw_events"]
    col.create_index([("tenantId", ASCENDING), ("receivedAt", DESCENDING)])
    col.create_index("eventId", unique=True)
    col.create_index("receivedAt", expireAfterSeconds=30 * 24 * 3600)  # TTL: 30 days
    return col


def save(col, event_id: str, tenant_id: str, body: dict) -> None:
    col.update_one(
        {"eventId": event_id},
        {"$setOnInsert": {"eventId": event_id, "tenantId": tenant_id, "receivedAt": datetime.now(timezone.utc), "body": body}},
        upsert=True,
    )


def list_recent(col, tenant_id: str, limit: int = 20) -> list[dict]:
    return list(col.find({"tenantId": tenant_id}, {"_id": 0}).sort("receivedAt", DESCENDING).limit(limit))


if __name__ == "__main__":
    print(__doc__)
