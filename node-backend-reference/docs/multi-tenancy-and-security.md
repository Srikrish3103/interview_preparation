# Multi-tenancy & security

## Three tenancy models
| Model | Isolation | Cost | Ops effort | Used here? |
|---|---|---|---|---|
| Shared schema, `tenant_id` column | Logical (RLS) | Lowest | Lowest | ✅ |
| Schema per tenant | Medium | Medium | Migrations × N schemas | |
| Database per tenant | Strongest | Highest | Highest | Option for enterprise tier |

## How isolation is enforced (defense in depth)
1. **Tenant comes from the JWT**, never from the request body/URL — `src/modules/auth/auth.service.ts` (`tid` claim).
2. **Every tenant query runs in `withTenant()`** — `src/db/pool.ts` sets `app.tenant_id` with `set_config(..., true)` (transaction-local, so a pooled connection can't leak it).
3. **Postgres Row-Level Security** — `src/db/migrations/001_init.sql`. `USING` filters reads, `WITH CHECK` blocks writes with another tenant's id.
4. **The app connects as `app_user`** (not owner, not superuser), so RLS can't be bypassed. Only auth uses the owner pool.
5. **MongoDB has no RLS** → `MongoRawEventStore.listRecent` always filters by `tenantId` in code.
6. **Redis keys are prefixed by tenant** (`cache:<tenant>:...`, `rl:<tenant>:...`).

Tests proving it: `tests/integration/api.test.ts` → *multi-tenancy isolation* (including a raw SQL insert with another tenant's id being rejected by RLS) and `worker.test.ts` → *cannot write into tenant Y*.

## Security checklist in the code
| Concern | Where |
|---|---|
| Password hashing (bcrypt, 10 rounds) | `auth.service.ts` |
| No user enumeration on login | same message for unknown email and wrong password |
| JWT pinned to HS256, expiry | `auth.service.ts` |
| RBAC (`admin` / `member`) | `requireRole()` in `auth.middleware.ts` |
| Input validation on every route | zod schemas + `validate()` |
| SQL injection | Bound parameters + whitelisted `groupBy` → SQL expression map (`costs.repository.ts`) |
| Rate limiting per tenant | `cache/rate-limiter.ts` |
| Security headers | `helmet()` in `api/app.ts` |
| Secrets | AWS Secrets Manager in CDK; Lambda resolves ARNs at cold start |
| Logs never contain passwords/tokens | pino `redact` in `observability/logger.ts` |

## Production hardening not done here (say this in interviews)
- `app_user` password is set in the migration for local dev; in prod rotate it via Secrets Manager (`ALTER ROLE app_user PASSWORD ...`).
- Refresh tokens + revocation list; short-lived access tokens.
- Per-tenant encryption keys (KMS) for enterprise customers.
