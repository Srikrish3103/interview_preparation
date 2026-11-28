# System design — K8s Cost Tracker

## 1. Requirements
| Type | Requirement | Number used for sizing |
|---|---|---|
| Functional | Tenants register clusters, agents push usage, users see cost by namespace/cluster/day, export CSV | — |
| Scale | 1,000 tenants × 20 clusters × 50 namespaces, 1 record / namespace / hour | 1,000,000 records/hour ≈ **280 writes/s** avg, ~1,000/s peak |
| Read | Dashboards, mostly last 30 days | ~50 reads/s, p95 < 200 ms |
| Storage | 1 KB/raw event, 150 B/cost row | raw 24 GB/day (Mongo, 30-day TTL ≈ 720 GB); costs 3.6 GB/day in Postgres |
| Availability | 99.9% API | ≈ 43 min downtime/month |

## 2. Architecture
```mermaid
flowchart LR
  Agent[K8s agent] -->|POST /v1/metrics| ALB
  User[React dashboard] -->|GET /v1/costs| ALB
  ALB --> API[API · ECS Fargate · 2-6 tasks]
  API -->|validate + 202| Q[(SQS / Kafka / RabbitMQ)]
  API --> Mongo[(MongoDB raw events, TTL 30d)]
  API --> Redis[(Redis cache + rate limit)]
  API --> PG[(PostgreSQL + RLS)]
  Q --> W[Worker · Lambda or container]
  W -->|price| Pricing[3rd-party pricing API]
  W --> PG
  W -->|invalidate| Redis
  W -->|costs.updated| SNS[(SNS fan-out)]
  Q -. 5 failures .-> DLQ[(DLQ)] --> Alarm[CloudWatch alarm]
  API --> S3[(S3 CSV reports)]
```

## 3. Key decisions (the "why" interviewers ask for)
| Decision | Choice | Why | Trade-off |
|---|---|---|---|
| Write path | Async: API enqueues, worker processes | API stays fast (~5 ms), spikes absorbed by queue, pricing API outages don't fail requests | Eventual consistency: dashboard lags a few seconds |
| Delivery semantics | At-least-once + idempotent consumer | Exactly-once across systems is impractical; dedupe by `event_id` is cheap | Extra `processed_events` table |
| Tenancy | Shared schema + `tenant_id` + Postgres RLS | Cheapest at 1,000 tenants, one migration path, DB enforces isolation | Noisy-neighbour risk; large tenants may later need their own DB |
| Costs store | PostgreSQL | Money needs constraints, transactions, joins, SQL aggregation | Vertical scaling limits → partition by month later |
| Raw store | MongoDB with TTL | Varying payload shapes, append-only, auto-expiry | Second database to operate |
| Cache | Redis cache-aside, versioned keys, 60 s TTL | Dashboards repeat the same queries | Stale for ≤60 s unless invalidated (we invalidate on write) |
| Deploy unit | **Modular monolith** (one codebase, `modules/*`) + separate worker process | One team, shared DB; modules have clean boundaries so any one can be extracted later | See section 5 |

## 4. Scaling path (numbers drive each step)
| Bottleneck | Signal | Fix |
|---|---|---|
| API CPU | ECS CPU > 60% | Auto-scale tasks 2 → 6 (already configured) |
| Worker lag | `ApproximateAgeOfOldestMessage` > 5 min | Raise Lambda `maxConcurrency` / Kafka partitions + consumers |
| Postgres writes | > ~5k inserts/s, WAL pressure | Batch inserts (`INSERT ... SELECT unnest(...)`), then monthly partitions on `usage_date` |
| Postgres reads | Dashboard queries > 200 ms | Daily rollup table maintained by worker; read replica for reports |
| Hot tenant | One tenant > 20% of traffic | Per-tenant rate limit (exists); move tenant to its own DB (tenant routing table) |
| Redis | Memory > 75% | Shorter TTL, cluster mode |

## 5. Microservices vs modular monolith
| | Modular monolith (this repo) | Microservices |
|---|---|---|
| Deploy | One artifact (+ worker) | Independent per service |
| Data | One DB, modules own their tables | DB per service |
| Calls between parts | In-process function call | Network (HTTP/gRPC/events) → latency, retries, partial failure |
| Transactions | Plain ACID transactions | Sagas / outbox pattern |
| Good when | 1-3 teams, domain still changing | Many teams, parts scale very differently, independent release cadence |
| How this repo prepares | Modules talk via services/interfaces, async work via the message bus → `metrics` + worker could become a service without rewriting callers | |

## 6. CAP / consistency
- Postgres (single primary): CP for cost data — a write is either committed or not.
- Read path is **eventually consistent** (queue + cache). The UI shows a `cached` badge so users understand.
- Idempotency keys + `event_id` dedupe make retries safe everywhere.

## 7. Failure modes
| Failure | Behaviour |
|---|---|
| Pricing API down | Retry 3× with backoff → circuit opens → static price list fallback |
| Worker crash mid-event | Message not acked → redelivered → `processed_events` dedupes |
| Poison message | `PermanentError` → DLQ immediately; transient → DLQ after 5 attempts; alarm fires |
| Redis down | Readiness probe fails → ALB stops routing to that task; cache errors surface as 500 (improvement: fail-open for cache reads) |
| Bad deploy | ECS deployment circuit breaker rolls back automatically |
