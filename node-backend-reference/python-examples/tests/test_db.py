"""Needs the local Postgres (costtracker DB with migrations) and Redis. Skipped if they are not reachable."""

import importlib
import os
import uuid

import pytest

psycopg = pytest.importorskip("psycopg")
redis = pytest.importorskip("redis")

rls = importlib.import_module("03_tenant_isolation_rls")
idem = importlib.import_module("04_idempotent_consumer")
cache_mod = importlib.import_module("05_redis_cache_rate_limit")
APP_URL = rls.APP_URL


@pytest.fixture(scope="module")
def conn():
    try:
        c = psycopg.connect(APP_URL, connect_timeout=2)
    except Exception as e:  # noqa: BLE001
        pytest.skip(f"Postgres not reachable: {e}")
    yield c
    c.close()


ADMIN_URL = os.environ.get("DATABASE_ADMIN_URL", "postgres://postgres:postgres@localhost:5432/costtracker")


def make_tenant(name: str) -> str:
    """Tenants are created by the admin role (RLS does not let app_user create them), like auth.repository.ts."""
    tid = str(uuid.uuid4())
    try:
        with psycopg.connect(ADMIN_URL, connect_timeout=2) as admin:
            admin.execute("INSERT INTO tenants (id, name) VALUES (%s, %s)", (tid, name))
            admin.commit()
    except Exception as e:  # noqa: BLE001
        pytest.skip(f"admin DB not reachable: {e}")
    return tid


@pytest.fixture
def tenant(conn):
    tid = str(uuid.uuid4())
    with conn.transaction():
        conn.execute("SELECT set_config('app.tenant_id', %s, true)", (tid,))
    return tid


def test_rls_hides_other_tenants(conn):
    a, b = make_tenant("tenant-a"), make_tenant("tenant-b")
    # clusters table has a tenant_id column and an RLS policy (migration 001)
    rls.with_tenant(conn, a, lambda c: c.execute(
        "INSERT INTO clusters (tenant_id, name, provider, region) VALUES (%s, 'a-cluster', 'aws', 'ap-south-1')", (a,)))
    assert rls.list_clusters(conn, a) == ["a-cluster"]
    assert rls.list_clusters(conn, b) == []


def test_duplicate_event_is_written_once(conn):
    tid = make_tenant("dup-tenant")
    rls.with_tenant(conn, tid, lambda c: c.execute(
        "INSERT INTO clusters (tenant_id, name, provider, region) VALUES (%s, 'dup-cluster', 'aws', 'ap-south-1')",
        (tid,)))
    cluster_id = rls.with_tenant(conn, tid, lambda c: c.execute(
        "SELECT id FROM clusters WHERE tenant_id = %s", (tid,)).fetchone()[0])
    event = {
        "eventId": str(uuid.uuid4()),
        "tenantId": tid,
        "payload": {"clusterId": str(cluster_id), "namespace": "web", "usageDate": "2026-11-01",
                    "cpuCoreHours": 2.0, "memoryGbHours": 4.0},
    }
    assert idem.process_usage_event(conn, event, 0.5) == "success"
    assert idem.process_usage_event(conn, event, 0.5) == "duplicate"
    count = rls.with_tenant(conn, tid, lambda c: c.execute(
        "SELECT count(*) FROM cost_records WHERE event_id = %s", (event["eventId"],)).fetchone()[0])
    assert count == 1


@pytest.fixture(scope="module")
def r():
    url = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
    client = redis.from_url(url)
    try:
        client.ping()
    except Exception as e:  # noqa: BLE001
        pytest.skip(f"Redis not reachable: {e}")
    return client


def test_cache_hit_after_miss_and_invalidation(r):
    tenant = f"t-{uuid.uuid4()}"
    cache = cache_mod.RedisCache(r, ttl_seconds=30)
    _, hit1 = cache.get_or_load(tenant, "summary", lambda: {"v": 1})
    _, hit2 = cache.get_or_load(tenant, "summary", lambda: {"v": 1})
    assert (hit1, hit2) == (False, True)
    cache.invalidate_tenant(tenant)
    _, hit3 = cache.get_or_load(tenant, "summary", lambda: {"v": 2})
    assert hit3 is False


def test_rate_limiter_blocks_after_limit(r):
    limiter = cache_mod.RedisRateLimiter(r, limit_per_minute=3, now=lambda: 1_000_000.0)
    subject = f"rl-{uuid.uuid4()}"
    results = [limiter.hit(subject)[0] for _ in range(4)]
    assert results == [True, True, True, False]
