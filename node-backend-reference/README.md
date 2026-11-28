# Node.js Backend Reference — K8s Cost Tracker (multi-tenant SaaS)

A complete, **tested** reference project that covers every topic in a Senior Backend Engineer (Node.js) JD.
Domain: a SaaS that tracks Kubernetes cost per tenant → cluster → namespace → day.

> Read the code in the order of the 8-week plan below. Every file starts with a `TOPIC:` comment explaining what it teaches.

## 8-week topic map → components → where it is in the code
| Wk | Topics | Components | Read these files |
|---|---|---|---|
| 1 | Node.js event loop, async/await, TypeScript, JS | Entry point with graceful shutdown, retry helper, config validation, compiler settings | `apps/backend/src/api/server.ts` (top-level await, graceful shutdown), `src/shared/retry.ts`, `src/config/env.ts`, `tsconfig.json` |
| 2 | RESTful API design, validation, JWT/OAuth auth, OpenAPI, 3rd-party SDK integration | HTTP API, request validation, login and token auth, API docs page, pricing client (timeout, retry, circuit breaker, fallback), report storage, cloud queue adapter | `src/api/app.ts`, `src/api/http.ts`, `src/modules/auth/*`, `src/api/openapi.ts` (served at `/docs`), `src/integrations/pricing.ts`, `src/messaging/sqs-bus.ts`, `src/storage/report-storage.ts` |
| 3 | PostgreSQL schema, indexes, `EXPLAIN`, transactions, data modelling | Database: schema migrations, connection pool, cost queries | `src/db/migrations/*.sql`, `src/db/pool.ts`, `src/modules/costs/costs.repository.ts`, **`docs/databases.md`** (measured 43.4 ms → 0.8 ms) |
| 4 | Caching and rate limiting, document stores, SQL vs NoSQL | Cache, rate limiter, raw event store | `src/cache/cache.ts`, `src/cache/rate-limiter.ts`, `src/modules/raw-events/raw-event-store.ts`, `docs/databases.md` |
| 5 | Multi-tenancy (RLS), SaaS design, SOLID, DRY | Database tenant isolation policies, tenant claims in tokens, composition root (wiring) | `001_init.sql` (RLS policies), `withTenant()` in `src/db/pool.ts`, `src/container.ts`, **`docs/multi-tenancy-and-security.md`**, **`docs/design-principles.md`** |
| 6 | Event-driven, async processing, message queues, streaming, retries, DLQ, idempotency | Message bus (4 adapters: in-memory, streaming, queue, broker), metrics worker, idempotency keys, dead-letter queues | `src/messaging/*` (4 adapters), `src/worker/metrics-handler.ts`, `src/modules/metrics/*` (Idempotency-Key), **`docs/event-driven.md`** |
| 7 | Serverless functions, containers, object storage, infrastructure as code, CI/CD, logging, monitoring, incident triage | Infrastructure stack (TypeScript and Python), raw infrastructure template, queue-triggered function, container image and local stack, CI/CD pipeline, metrics and logs, runbooks | `infra/cdk/lib/cost-tracker-stack.ts`, `infra/cdk-python/cost_tracker_stack.py`, `infra/cloudformation/messaging.yaml`, `src/lambda/sqs-handler.ts`, `apps/backend/Dockerfile`, `docker-compose.yml`, `../.github/workflows/node-backend-reference.yml`, `src/observability/*`, `docs/runbooks/*` |
| 8 | Frontend, CSS, frontend TypeScript; system design, data architecture, microservices vs modular monolith | Dashboard UI, styles, frontend tests, design docs and diagrams | `apps/web/src/*`, `apps/web/src/styles.css`, **`docs/system-design.md`**, **`docs/practice-designs.md`** |

**Testing across all weeks:** Vitest 5, Supertest 7, React Testing Library 16, CDK `assertions`.

## Architecture
![K8s Cost Tracker architecture](docs/images/architecture.png)

Numbered steps follow one usage record from the client to the database; details in [`docs/system-design.md`](docs/system-design.md).

## Repo layout
```
node-backend-reference/
├── apps/backend/        Node.js + TypeScript API, worker, Lambda handler, tests
│   ├── src/api/         Express app, middleware, OpenAPI
│   ├── src/modules/     auth · users · clusters · metrics · costs · reports · raw-events (routes → service → repository)
│   ├── src/messaging/   MessageBus interface + memory / Kafka / SQS+SNS / RabbitMQ adapters
│   ├── src/worker/      event consumer (idempotency, retries, DLQ)
│   ├── src/lambda/      AWS Lambda SQS handler (partial batch failures)
│   ├── src/db/          pool, withTenant(), migrations, seed
│   └── tests/           unit + integration (real Postgres & Redis)
├── apps/web/            React 19 + Vite + TypeScript dashboard (+ component tests)
├── infra/cdk/           AWS CDK: VPC, ECS Fargate, ALB, Lambda, SQS, SNS, RDS, ElastiCache, S3, alarms
├── infra/cdk-python/    Same AWS stack written in Python (CDK for Python), with tests
├── ts-simple/           Simplified TypeScript examples, one file per topic (start here)
├── docs/WALKTHROUGH.md  Plain-English guide to the full TypeScript backend
├── python-examples/     Python versions of the backend topics (retry, RLS, Kafka, SQS, RabbitMQ, Redis, Mongo, Lambda, JWT); see its README
├── infra/cloudformation raw CloudFormation template (messaging)
├── docker-compose.yml   every dependency locally
└── docs/                system design, databases, events, security, AWS/CI, runbooks, practice designs
```

## Run it

### Option A — Docker (everything, including Kafka/RabbitMQ/Mongo/LocalStack)
```bash
cd node-backend-reference
MESSAGE_BUS=kafka docker compose up --build      # or rabbitmq / sqs
```
- Swagger UI: http://localhost:3000/docs · Web: http://localhost:5173 · RabbitMQ UI: http://localhost:15672 (guest/guest)

### Option B — Only Postgres + Redis installed locally (fastest for reading/debugging)
```bash
cd apps/backend
npm ci
cp .env.example .env               # MESSAGE_BUS=memory, set MONGO_URL= (empty) to use in-memory store
createdb costtracker               # or: psql -U postgres -c "CREATE DATABASE costtracker"
set -a; . ./.env; set +a
npm run migrate && npm run seed    # demo login: admin@demo.dev / password123
npm run dev:api                    # worker runs in-process when MESSAGE_BUS=memory
cd ../web && npm ci && npm run dev # http://localhost:5173 (proxies /v1 to :3000)
```

### Try the API with curl
```bash
TOKEN=$(curl -s -XPOST localhost:3000/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@demo.dev","password":"password123"}' | jq -r .accessToken)
curl -s "localhost:3000/v1/costs/summary?from=2026-11-01&to=2026-11-30&groupBy=namespace" -H "Authorization: Bearer $TOKEN" -i | grep -i x-cache
curl -s "localhost:3000/v1/costs/top-namespaces?from=2026-11-01&to=2026-11-30&limit=3" -H "Authorization: Bearer $TOKEN"
```

## Tests
| Package | Command | What runs |
|---|---|---|
| backend | `npm test` (needs Postgres on :5432 user `postgres/postgres`, Redis on :6379) | 51 tests: retry/backoff, circuit breaker, pricing client, env, schemas, Lambda contract; HTTP end-to-end (auth, RBAC, **tenant isolation incl. raw RLS check**, ingest→worker→summary with exact numbers, cache HIT/MISS + invalidation, idempotency replay/mismatch, reports, rate limit 429), worker (duplicate & concurrent delivery, retry, DLQ, permanent errors) |
| web | `npm test` | Login flow, error display, bar scaling, API client |
| infra | `npm test` / `npx cdk synth` | CloudFormation assertions (DLQ redrive, Lambda partial batch, Fargate, S3 security, alarms) + real Lambda bundling |

Override DB/Redis for tests with `TEST_PG_HOST`, `TEST_PG_SUPER`, `TEST_REDIS_URL`.

## What runs where in tests
- Real: PostgreSQL 16 (RLS, migrations, SQL), Redis (cache, rate limiter).
- In-memory substitutes (same interfaces): message bus, Mongo store. The Kafka / SQS / RabbitMQ / Mongo adapters run for real via `docker compose`.
