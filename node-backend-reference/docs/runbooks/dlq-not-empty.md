# Runbook: DLQ not empty

**Alarm:** `DlqNotEmpty` — messages in `metrics-ingested-dlq-<stage>`.
**Meaning:** an event failed permanently (bad data) or exhausted 5 attempts (dependency outage).

1. Peek at messages (do not delete):
   `aws sqs receive-message --queue-url $DLQ_URL --max-number-of-messages 10 --visibility-timeout 0`
2. Read `payload.error` (app DLQ) or worker logs by `eventId`:
   - `cluster ... not found` → tenant deleted the cluster / agent misconfigured → contact tenant, then purge those messages.
   - `pricing API ...` / timeouts → dependency outage → confirm it is healthy again.
   - DB errors → check RDS CPU/connections.
3. Fix the cause, then **redrive**: SQS console → DLQ → *Start DLQ redrive* (or `aws sqs start-message-move-task --source-arn <dlq-arn>`). Safe because the consumer is idempotent.
4. Confirm `worker_events_processed_total{outcome="success"}` rises and the DLQ drains to 0.
5. If it was a code bug: add a test reproducing the payload before closing.
