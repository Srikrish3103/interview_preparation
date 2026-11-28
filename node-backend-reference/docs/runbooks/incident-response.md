# Incident response (triage → mitigate → investigate → learn)

## 1. Triage (first 5 minutes)
| Question | Where to look |
|---|---|
| What is broken, for whom? | Alarm description, ALB 5xx by target, error logs grouped by `tenantId` |
| Since when? | CloudWatch metric graphs; correlate with the last deploy time in ECS |
| How bad? | % of requests failing, number of tenants affected → set severity |

| Severity | Definition | Response |
|---|---|---|
| SEV1 | All tenants down or data loss/leak | Page on-call + lead, status page, updates every 30 min |
| SEV2 | One feature down / many tenants degraded | On-call, updates hourly |
| SEV3 | Minor, workaround exists | Ticket, next business day |

## 2. Mitigate first, root-cause later
- Bad deploy? Roll back (ECS circuit breaker may already have; else redeploy previous task definition).
- Dependency down? Circuit breaker + fallback (pricing). Scale out if saturated.
- One noisy tenant? Lower its rate limit.

## 3. Investigate
- Follow one failing request end-to-end with `X-Request-Id` → API log → `eventId` → worker log.
- Logs are JSON: filter `{ $.level >= 50 && $.tenantId = "..." }` in CloudWatch Logs Insights.
- Metrics: `http_request_duration_seconds`, `worker_events_processed_total{outcome}`, `cache_requests_total`.

## 4. Learn — blameless postmortem template
```
Summary:        what happened, impact (tenants, duration, $)
Timeline (IST): detection → mitigation → resolution
Root cause:     5 whys
What went well / what didn't
Action items:   owner + due date (tests, alarms, runbook updates)
```
