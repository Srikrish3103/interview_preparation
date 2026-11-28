# Backend Interview Prep — Python (beginner-friendly)

A small Python backend (FastAPI) that touches every topic in the 8-week plan. The example is a plain **notes app** — no cost tracking, so you can focus on the concepts.

Run it: `python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && python -m pytest -q` (9 tests).
Start the API: `uvicorn app.main:app --reload`, then open http://127.0.0.1:8000/docs.

## Topic map

| Week | Topic | Where to look | What to say in an interview |
|---|---|---|---|
| 1 | Python basics, async work, retries | `app/retry.py` | "Retry with backoff: wait 0.1s, 0.2s, 0.4s, then give up." |
| 2 | REST API, validation, status codes | `app/main.py` | "Bad input returns 422; missing login returns 401; too many requests return 429." |
| 2 | Authentication (signed token) | `app/auth.py` | "The server signs the token with a secret and checks the signature on every request." |
| 3 | SQL, tables, indexes | `app/db.py` | "An index on `tenant_id` makes per-tenant lookups fast." |
| 4 | Caching, rate limiting | `app/cache.py`, `app/rate_limit.py` | "Cache-aside: check the cache, load on a miss, clear on a write." |
| 5 | Multi-tenancy | `app/db.py` (`WHERE tenant_id = ?`), `tests/test_api.py::test_tenant_isolation` | "Every query filters by tenant; a test proves tenant B can't see tenant A's data." |
| 6 | Queues, workers, idempotency | `app/worker.py`, `POST /jobs` | "A queue decouples the request from the work; the Idempotency-Key stops duplicates." |
| 7 | Testing, Docker, CI | `tests/`, `Dockerfile`, `.github/workflows/` | "Tests use TestClient, no real server; Docker builds the same image CI tests." |
| 8 | System design | Section below | Explain the request path in the diagram below. |

## Request path (system design in one picture)
```
Client ──POST /notes──▶ auth (token check) ──▶ rate limit ──▶ retry ──▶ SQL insert (tenant_id)
Client ──GET /notes───▶ auth ──▶ rate limit ──▶ cache? ──miss──▶ SQL select (tenant_id) ──▶ store in cache
Client ──POST /jobs───▶ auth ──▶ queue ──▶ worker thread (idempotency check) ──▶ results
```

## Files
```
app/main.py         API routes (start here)
app/auth.py         login + token check
app/db.py           SQLite table and queries (tenant-filtered)
app/cache.py        in-memory cache with expiry
app/rate_limit.py   per-tenant limit per minute
app/retry.py        retry with exponential backoff
app/worker.py       queue + background worker + idempotency
tests/              API tests and a unit test
Dockerfile          container image
```

## Demo logins
- alice@demo.dev / password123 (tenant-a)
- bob@demo.dev / secret456 (tenant-b)

## Good interview questions to practise
1. Why does `list_notes` take a `tenant_id`? (multi-tenancy)
2. What happens if the same job is sent twice? (idempotency)
3. Why clear the cache after `create_note`? (cache invalidation)
4. What would you change before production? (real database, Redis instead of memory, real secret from a secret manager, HTTPS, Postgres row-level security)

## Full roadmap: components and where they live
| Component (from the roadmap) | Small runnable example | Used in the app |
|---|---|---|
| Retry with backoff | `python-examples/01_retry_backoff.py` | `app/retry.py` |
| Circuit breaker | `python-examples/02_circuit_breaker.py` | — |
| Tenant isolation (Postgres RLS) | `python-examples/03_tenant_isolation_rls.py` | `app/db.py` (`WHERE tenant_id`) |
| Idempotent consumer | `python-examples/04_idempotent_consumer.py` | `app/worker.py` |
| Redis cache and rate limit | `python-examples/05_redis_cache_rate_limit.py` | `app/cache.py`, `app/rate_limit.py` |
| Kafka producer and consumer | `python-examples/06_kafka_producer_consumer.py` | — |
| AWS SQS and SNS | `python-examples/07_sqs_sns.py` | — |
| RabbitMQ and dead-letter queue | `python-examples/08_rabbitmq_dlq.py` | — |
| MongoDB raw events | `python-examples/09_mongo_raw_events.py` | — |
| AWS Lambda SQS handler | `python-examples/10_lambda_sqs_handler.py` | `lambda/lambda_handler.py` |
| JWT auth and validation | `python-examples/11_jwt_auth_validation.py` | `app/auth.py` |
| AWS infrastructure as code (CDK) | `infra/cdk-python/cost_tracker_stack.py` | — |

Run the examples: `cd python-examples && pip install -r requirements.txt && python -m pytest -q` (Kafka, Redis and Postgres tests skip if those services are not running).
Infrastructure: `cd infra/cdk-python && pip install -r requirements.txt && python -m pytest -q`. The stack's Docker image comes from the root `Dockerfile`; the Lambda code comes from `lambda/`.
