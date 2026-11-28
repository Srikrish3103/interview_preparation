# AWS, Docker & CI/CD

## AWS services used (`infra/cdk/lib/cost-tracker-stack.ts`)
| Service | Role | Notable settings |
|---|---|---|
| VPC | Network | 2 AZs, private subnets for DB/Redis/Lambda, 1 NAT |
| ECS Fargate + ALB | API containers (serverless containers) | 2–6 tasks, CPU target 60%, `/health/ready` health check, deployment circuit breaker rollback, `minHealthyPercent: 100` |
| Lambda | Worker (serverless functions) | Node 22 ARM64, SQS trigger batch 10, `ReportBatchItemFailures`, `maxConcurrency: 5`, esbuild bundle |
| SQS | Work queue + DLQ | visibility 180 s (≥ 6× Lambda timeout), `maxReceiveCount: 5` |
| SNS | Fan-out `cost-events` | SQS subscription with raw delivery |
| RDS PostgreSQL 16 | Primary DB | Encrypted, private, Multi-AZ in prod, generated secret |
| ElastiCache Redis | Cache + rate limits | Private SG only from app SG |
| S3 | Reports | Block public access, SSE, SSL-only, lifecycle IA@30 d / expire@365 d |
| Secrets Manager | JWT secret, DB password | Injected as ECS secrets; Lambda reads ARNs at cold start |
| CloudWatch | Logs + alarms | DLQ not empty, ALB 5xx, queue backlog age |

`infra/cloudformation/messaging.yaml` is the same messaging layer in **raw CloudFormation** (Parameters, Conditions, `!GetAtt`, `!Sub`, Outputs/Exports) — validated with `cfn-lint`.

## Commands
```bash
cd infra/cdk
npm ci && npm test          # assertions on the generated template
npx cdk synth               # -> cdk.out/*.template.json (CloudFormation)
npx cdk diff                # what would change
npx cdk deploy --all        # needs AWS credentials; costs real money (NAT, RDS, ALB ≈ $80-120/month)
npx cdk destroy --all       # tear down
```
Migrations in AWS: run once per deploy as a one-off ECS task:
`aws ecs run-task ... --overrides '{"containerOverrides":[{"name":"web","command":["node","dist/db/migrate.js"]}]}'`

## Docker
- Multi-stage `apps/backend/Dockerfile`: build stage compiles TS, runtime stage has only `dist` + prod deps, runs as non-root `node`, has `HEALTHCHECK`.
- One image, two roles: API (`dist/api/server.js`) and worker (`dist/worker/main.js`).
- `docker-compose.yml` runs Postgres, Redis, Mongo, Kafka (KRaft), RabbitMQ, LocalStack (SQS/SNS/S3), API, 2 workers, web.

## CI/CD (`.github/workflows/node-backend-reference.yml` at repo root)
| Job | What it proves |
|---|---|
| backend | `npm ci` → typecheck → unit + integration tests against Postgres & Redis **service containers** → build |
| web | typecheck → component tests → Vite build |
| infra | CDK typecheck → template assertions → `cdk synth` (real esbuild bundling) |
| docker | Image builds (with GitHub Actions layer cache) |
| deploy | Manual trigger on `main` only; **OIDC** role (no AWS keys stored); `environment: dev` can require reviewer approval |

Path filters mean the workflow only runs when this folder changes.
