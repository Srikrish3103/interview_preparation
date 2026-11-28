# Python examples: the same topics as the TypeScript backend

Each file is a short, commented Python version of one TypeScript file in `apps/backend/`. Read them side by side.

| # | Topic | Python file | TypeScript file it mirrors | Runs here? |
|---|---|---|---|---|
| 1 | Retry with exponential backoff + jitter | `01_retry_backoff.py` | `apps/backend/src/shared/retry.ts` | Yes (offline) |
| 2 | Circuit breaker | `02_circuit_breaker.py` | `apps/backend/src/shared/circuit-breaker.ts` | Yes (offline) |
| 3 | Tenant isolation with PostgreSQL RLS | `03_tenant_isolation_rls.py` | `apps/backend/src/db/pool.ts`, `migrations/001_init.sql` | Needs Postgres |
| 4 | Idempotent consumer (`processed_events`) | `04_idempotent_consumer.py` | `apps/backend/src/worker/metrics-handler.ts` | Needs Postgres |
| 5 | Redis cache-aside + rate limiter | `05_redis_cache_rate_limit.py` | `apps/backend/src/cache/*.ts` | Needs Redis |
| 6 | Kafka producer / consumer (keyed by tenant) | `06_kafka_producer_consumer.py` | `apps/backend/src/messaging/kafka-bus.ts` | Needs Kafka (not run here) |
| 7 | SQS work queue + SNS broadcast (boto3) | `07_sqs_sns.py` | `apps/backend/src/messaging/sqs-bus.ts` | Needs AWS or LocalStack (not run here) |
| 8 | RabbitMQ topic exchange + dead-letter queue | `08_rabbitmq_dlq.py` | `apps/backend/src/messaging/rabbitmq-bus.ts` | Needs RabbitMQ (not run here) |
| 9 | MongoDB raw events (TTL, upsert) | `09_mongo_raw_events.py` | `apps/backend/src/modules/raw-events/raw-event-store.ts` | Needs MongoDB (not run here) |
| 10 | Lambda SQS handler with partial batch failures | `10_lambda_sqs_handler.py` | `apps/backend/src/lambda/sqs-handler.ts` | Yes (offline) |
| 11 | Validation (pydantic), bcrypt, JWT | `11_jwt_auth_validation.py` | `apps/backend/src/modules/auth/*` | Yes (offline) |

## Run

```bash
cd node-backend-reference/python-examples
python3 -m venv .venv && . .venv/bin/activate
pip install psycopg[binary] redis pydantic pyjwt bcrypt boto3 kafka-python pika pymongo pytest

python 01_retry_backoff.py          # any file with a demo under __main__ runs on its own
pytest -q                           # offline tests + DB/Redis tests (skipped if services are down)
```

For the database tests, the TypeScript project's migrations must be applied to the `costtracker` database first (`npm run migrate` in `apps/backend`).

## Notes

- Kafka, RabbitMQ, MongoDB and AWS (SQS/SNS/Lambda) are not reachable from the environment this repo was built in, so files 6–9 are written against their documented APIs but not executed. To run them, use `docker compose up` (Kafka, RabbitMQ, Mongo) or LocalStack (`AWS_ENDPOINT_URL=http://localhost:4566`).
- Files 3 and 4 use the `app_user` role, which is subject to Row-Level Security, the same as the TypeScript code.
