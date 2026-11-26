# Event-driven processing

## Flow
1. `POST /v1/metrics` validates, archives raw payload (Mongo), publishes `metrics.ingested`, returns **202**.
2. Worker (`src/worker/metrics-handler.ts`) consumes, prices, writes `cost_records`, invalidates cache, publishes `costs.updated`.

## Brokers compared (all four adapters are in `src/messaging/`)
| | Kafka | SQS | SNS | RabbitMQ |
|---|---|---|---|---|
| Model | Distributed log (replayable) | Queue (point-to-point) | Pub/sub push | Broker with exchanges + queues |
| Ordering | Per partition (we key by `tenantId`) | None (FIFO queues: per group) | None | Per queue |
| Retention | Days/forever, replay by offset | Until deleted (max 14 d) | None | Until acked |
| Scaling consumers | Consumers in a group ≤ partitions | Unlimited | Subscribers | Competing consumers |
| DLQ | Retry/DLQ topics (app-managed) | Native redrive policy | Via SQS subscriber | Dead-letter exchange |
| Ops | Heavy (or MSK/Confluent) | Zero | Zero | Medium |
| Pick it when | Event streaming, replay, high throughput | Simple AWS work queues | Fan-out notifications | Complex routing, RPC-ish patterns |

## Delivery guarantees
- **At-most-once**: ack before processing → can lose messages.
- **At-least-once** (used here): ack after processing → may get duplicates.
- **Effectively-once** = at-least-once + **idempotent consumer**:
  ```sql
  INSERT INTO processed_events (event_id, tenant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING; -- 0 rows → duplicate
  INSERT INTO cost_records (...);                                                            -- same transaction
  ```
  Test: `worker.test.ts` → 3 concurrent deliveries of one event → exactly 1 row.

## Retries & DLQ
| Error type | Example | Action |
|---|---|---|
| Transient | timeout, 5xx, 429 | Retry with exponential backoff + jitter: 200, 400, 800, 1600 ms (`shared/retry.ts`) |
| Permanent | cluster not found, bad payload | No retry → DLQ immediately (`PermanentError`) |
| Exhausted | still failing after 5 attempts | DLQ + CloudWatch alarm → `docs/runbooks/dlq-not-empty.md` |

On Lambda, retries are SQS redeliveries instead: the handler returns `batchItemFailures` so only failed messages come back (`src/lambda/sqs-handler.ts`).

## API-side idempotency
`Idempotency-Key` header → stored response in `idempotency_keys` → same key + same body replays; different body → 422. Event ids are derived from the key (`deterministicId`), so even two racing requests produce the same `event_id`.

## Patterns to know for interviews
- **Transactional outbox**: write the event to an `outbox` table in the same DB transaction as the business change; a relay publishes it. Fixes "DB committed but publish failed". (Here the API publishes after validation and has no DB business write, so it isn't needed; the worker publishes `costs.updated` after commit — a lost notification is acceptable.)
- **Saga**: a chain of local transactions with compensating actions across services.
- **Back-pressure**: RabbitMQ `prefetch(10)`, Lambda `maxConcurrency: 5`, Kafka consumer count ≤ partitions.
