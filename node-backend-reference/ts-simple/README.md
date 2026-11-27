# ts-simple: the same ideas, one small TypeScript file each

Read these after `docs/WALKTHROUGH.md`. Each file is a single topic with no framework, dependency injection, or generics. The full project lives in `apps/backend/`.

| File | Topic | Mirrors (full project) | Tested |
|---|---|---|---|
| `01-retry-backoff.ts` | Retry with backoff + jitter | `apps/backend/src/shared/retry.ts` | Yes |
| `02-circuit-breaker.ts` | Circuit breaker | `shared/circuit-breaker.ts` | Yes |
| `03-tenant-isolation-rls.ts` | Postgres Row-Level Security per tenant | `db/pool.ts`, `001_init.sql` | Yes (needs Postgres) |
| `04-idempotent-consumer.ts` | Process each event once | `worker/metrics-handler.ts` | Yes (needs Postgres) |
| `05-redis-cache-rate-limit.ts` | Cache-aside and rate limit | `cache/*.ts` | Yes (needs Redis) |
| `06-kafka-producer-consumer.ts` | Kafka, keyed by tenant | `messaging/kafka-bus.ts` | Typecheck only (needs Kafka) |
| `10-lambda-sqs-handler.ts` | Lambda, partial batch failures | `lambda/sqs-handler.ts` | Yes |
| `11-validation-jwt-auth.ts` | zod validation, bcrypt, JWT | `modules/auth/*` | Yes |

Not yet ported to this folder: SQS/SNS, RabbitMQ, MongoDB (the Python versions in `python-examples/` cover these).

## Run

```bash
cd ts-simple
npm install
npm test         # 11 tests; database and Redis tests skip if the service is down
npm run typecheck
```

The database tests need the migrations from `apps/backend` applied to `costtracker` first.
