# Node.js Backend Reference — K8s Cost Tracker (multi-tenant SaaS)

A complete, **tested** reference project that covers every topic in a Senior Backend Engineer (Node.js) JD.
Domain: a SaaS that tracks Kubernetes cost per tenant → cluster → namespace → day.

> Read the code in the order of the 8-week plan below. Every file starts with a `TOPIC:` comment explaining what it teaches.

## 8-week topic map → where it is in the code
| Wk | Topics | Read these files |
|---|---|---|
| 1 | Node.js event loop, async/await, TypeScript, JS | `apps/backend/src/api/server.ts` (top-level await, graceful shutdown), `src/shared/retry.ts`, `src/config/env.ts`, `tsconfig.json` |
| 2 | RESTful API design, validation, JWT/OAuth auth, OpenAPI, 3rd-party SDK integration | `src/api/app.ts`, `src/api/http.ts`, `src/modules/auth/*`, `src/api/openapi.ts` (served at `/docs`), `src/integrations/pricing.ts` (timeout + retry + circuit breaker + fallback), AWS SDK v3 in `src/messaging/sqs-bus.ts`, `src/storage/report-storage.ts` |
| 3 | PostgreSQL schema, indexes, `EXPLAIN`, transactions, data modelling | `src/db/migrations/*.sql`, `src/db/pool.ts`, `src/modules/costs/costs.repository.ts`, **`docs/databases.md`** (measured 43.4 ms → 0.8 ms) |
| 4 | Redis cache + rate limit, MongoDB, SQL vs NoSQL | `src/cache/cache.ts`, `src/cache/rate-limiter.ts`, `src/modules/raw-events/raw-event-store.ts`, `docs/databases.md` |
| 5 | Multi-tenancy (RLS), SaaS design, SOLID, DRY | `001_init.sql` (RLS policies), `withTenant()` in `src/db/pool.ts`, `src/container.ts`, **`docs/multi-tenancy-and-security.md`**, **`docs/design-principles.md`** |
| 6 | Event-driven, async processing, Kafka, SNS/SQS, RabbitMQ, retries, DLQ, idempotency | `src/messaging/*` (4 adapters), `src/worker/metrics-handler.ts`, `src/modules/metrics/*` (Idempotency-Key), **`docs/event-driven.md`** |
| 7 | AWS Lambda, ECS/Fargate, S3, CloudFormation, Docker, GitHub Actions, logging, monitoring, incident triage | `infra/cdk/lib/cost-tracker-stack.ts`, `infra/cloudformation/messaging.yaml`, `src/lambda/sqs-handler.ts`, `apps/backend/Dockerfile`, `docker-compose.yml`, `../.github/workflows/node-backend-reference.yml`, `src/observability/*`, `docs/runbooks/*` |
| 8 | React, CSS, frontend TypeScript; system design, data architecture, microservices vs modular monolith | `apps/web/src/*`, `apps/web/src/styles.css`, **`docs/system-design.md`**, **`docs/practice-designs.md`** |

## Architecture
```mermaid
flowchart LR
  Agent[K8s agent / React UI] --> API[Express API<br/>auth · validation · rate limit]
  API -->|202 Accepted| Bus[(Kafka / SQS / RabbitMQ)]
  API --> Mongo[(MongoDB raw events)]
  API --> Redis[(Redis)]
  API --> PG[(PostgreSQL + RLS)]
  Bus --> Worker[Worker<br/>idempotent · retry · DLQ]
  Worker --> Pricing[3rd-party pricing API]
  Worker --> PG
  Worker --> SNS[(costs.updated fan-out)]
  API --> S3[(S3 reports)]
```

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
