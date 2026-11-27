# Walkthrough: the TypeScript backend in plain English

Read this before the code. It explains what each folder is for and follows one request from start to finish.

## 1. The one-sentence version

The backend receives cost data from Kubernetes clusters, saves it, and returns cost reports to a dashboard. Everything else (queues, Redis, Mongo, Lambda) exists to make that fast, safe, and able to handle bursts.

## 2. What each folder does

| Folder | Plain meaning | Read it when |
|---|---|---|
| `src/api/` | The web server: routes, login check, error handling | You want to know how a URL is handled |
| `src/modules/*/` | One folder per feature (clusters, costs, metrics, auth) | You want the logic of one feature |
| `src/db/` | Database connection, table definitions, migrations | You want to see the tables |
| `src/messaging/` | Sends and receives messages between parts of the system | You want to see queues |
| `src/worker/` | Background process that reads messages and writes costs | You want to see what happens after an upload |
| `src/cache/` | Redis: remembers answers so the database is not asked every time | You want to see speed-ups |
| `src/shared/` | Small helpers: retry, circuit breaker, error types | You want the reliability tools |
| `src/integrations/` | Talks to outside services (the pricing API) | You want to see how prices are fetched |
| `src/lambda/` | Same worker logic, packaged to run on AWS Lambda | You want to see the serverless version |
| `src/container.ts` | Builds all the pieces and hands them to each other | You want to see how the parts connect |
| `src/config/env.ts` | Reads settings (database URL, secrets) and checks them | You want to see configuration |
| `infra/cdk/` | AWS setup written as code (TypeScript) | You want to see the cloud resources |
| `infra/cdk-python/` | Same AWS setup, in Python | You prefer Python |
| `apps/web/` | The React dashboard | You want to see the screen |
| `tests/` | Automated checks that the code works | You want examples of expected behaviour |

## 3. Follow one request: "upload today's usage"

A Kubernetes agent sends usage numbers to `POST /metrics`. Here is what happens, step by step.

```
Agent ──POST /metrics──▶ API (api/)
                           │  1. check login token (modules/auth)
                           │  2. check Idempotency-Key (has this been sent before?)
                           │  3. validate body (zod schema)
                           ▼
                      metrics.service.ts
                           │  4. save raw copy ──▶ MongoDB (raw events, kept 30 days)
                           │  5. publish message ─▶ queue (Kafka / SQS / RabbitMQ)
                           ▼
                      API replies 202 Accepted  (fast: the work is not done yet)

Queue ──message──▶ Worker (worker/metrics-handler.ts)
                           │  6. already processed this eventId? → stop
                           │  7. get price (pricing client, with timeout + fallback)
                           │  8. in ONE database transaction:
                           │        insert processed_events
                           │        insert cost_records
                           │  9. clear cached reports for this tenant (Redis)
                           │ 10. publish "costs.updated"
                           ▼
                      If it keeps failing → Dead-letter queue (for a person to look at)
```

Why it is split this way: the agent should never wait for the database. The queue absorbs bursts. Step 6 means a repeated message does no harm.

## 4. The ideas behind the code (one line each)

| Idea | What it means here | File |
|---|---|---|
| Multi-tenant | One database serves many companies; each only sees its own rows | `db/pool.ts`, `001_init.sql` |
| Row-Level Security | The database itself hides other companies' rows | `001_init.sql` (policies) |
| Retry with backoff | Try again after 0.2 s, 0.4 s, 0.8 s… with a little randomness | `shared/retry.ts` |
| Circuit breaker | Stop calling a service that keeps failing; wait, then test again | `shared/circuit-breaker.ts` |
| Idempotent | Doing the same thing twice gives the same result as once | `worker/metrics-handler.ts` |
| Cache-aside | Check Redis first; on a miss, load from the database and store | `cache/cache.ts` |
| Rate limit | Max N requests per tenant per minute | `cache/rate-limiter.ts` |
| Message bus port | One interface, four adapters (memory, Kafka, SQS, RabbitMQ) | `messaging/types.ts`, `factory.ts` |
| Dead-letter queue | Where messages go after repeated failure | `messaging/*-bus.ts` |

## 5. Where to start reading (30 minutes, in this order)

1. `src/api/app.ts`: the list of URLs.
2. `src/modules/metrics/metrics.service.ts`: the upload path (step 4–5 above).
3. `src/worker/metrics-handler.ts`: the background path (steps 6–10).
4. `apps/backend/src/db/migrations/001_init.sql`: the tables and the tenant rules.
5. `src/container.ts`: how everything is connected.

Then the simpler versions in `ts-simple/`, one topic per file.

## 6. What is intentionally complex

The project is written to show production patterns in one place. You do not need all of it to learn the ideas. The `ts-simple/` folder shows each idea alone, with no framework, dependency injection, or generics.
