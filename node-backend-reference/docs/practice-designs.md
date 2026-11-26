# 5 practice system-design questions (with answer outlines)

Use the same 6-step frame every time: **requirements → numbers → API → data model → high-level diagram → deep dive + trade-offs**.

## 1. Multi-tenant usage-based billing (like this repo, extended)
- Numbers: 10k tenants, 100M usage events/day ≈ 1,160/s.
- API: `POST /usage` (idempotency key), `GET /invoices/:month`.
- Data: usage events → Kafka → hourly aggregates (Postgres partitioned by month) → invoice job.
- Deep dive: exactly-once counting (dedupe by event id), late events (watermark, re-open invoice window), money as integer cents.

## 2. URL shortener
- Numbers: 100M new URLs/month (~40 writes/s), 100:1 read ratio (~4k reads/s).
- Key: base62 of a counter (no collisions) vs hash (needs collision check).
- Read path: Redis cache in front of DB, 301 vs 302 (analytics needs 302).
- Scale: DynamoDB / Cassandra keyed by short code; analytics via Kafka → OLAP store.

## 3. Notification service (email/SMS/push)
- SNS/Kafka topic per channel, per-user preferences, templates.
- Rate limit per provider, retries with backoff, DLQ, provider failover (circuit breaker).
- Idempotency to avoid double sends; quiet hours; priority queues.

## 4. Rate limiter as a service
- Algorithms: fixed window (this repo), sliding log, sliding window counter, token bucket.
- Redis + Lua for atomic check-and-increment; local in-memory pre-check to cut Redis calls.
- Failure mode decision: fail-open vs fail-closed.

## 5. Real-time dashboard for K8s metrics
- Agents → Kafka (partition by cluster) → stream processor (1-min aggregates) → time-series DB (TimescaleDB/ClickHouse).
- Push to browsers via WebSockets/SSE; fan-out via Redis pub/sub between API nodes.
- Downsampling + retention tiers (1-min for 7 d, 1-h for 1 y).
