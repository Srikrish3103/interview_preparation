/**
 * Express app factory. Takes ALL dependencies as arguments (no globals) -> easy to test with
 * supertest and fakes. Wiring of real implementations happens in container.ts (composition root).
 */
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { Redis } from 'ioredis';
import type { RedisRateLimiter } from '../cache/rate-limiter.js';
import type { Db } from '../db/pool.js';
import type { Logger } from '../observability/logger.js';
import { registry as promRegistry } from '../observability/metrics.js';
import { authenticate } from '../modules/auth/auth.middleware.js';
import { authRoutes } from '../modules/auth/auth.routes.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { clustersRoutes } from '../modules/clusters/clusters.routes.js';
import type { ClustersService } from '../modules/clusters/clusters.service.js';
import { costsRoutes } from '../modules/costs/costs.routes.js';
import type { CostsService } from '../modules/costs/costs.service.js';
import { metricsRoutes } from '../modules/metrics/metrics.routes.js';
import type { MetricsService } from '../modules/metrics/metrics.service.js';
import type { RawEventStore } from '../modules/raw-events/raw-event-store.js';
import { rawEventsRoutes } from '../modules/raw-events/raw-events.routes.js';
import { reportsRoutes } from '../modules/reports/reports.routes.js';
import type { ReportsService } from '../modules/reports/reports.service.js';
import { usersRoutes, type UsersService } from '../modules/users/users.module.js';
import { errorHandler, metricsTimer, requestId, tenantRateLimit } from './middleware.js';
import { buildOpenApiDocument } from './openapi.js';

export interface AppDeps {
  logger: Logger;
  db: Db;
  redis: Redis;
  rateLimiter: RedisRateLimiter;
  auth: AuthService;
  clusters: ClustersService;
  metrics: MetricsService;
  costs: CostsService;
  reports: ReportsService;
  users: UsersService;
  rawEvents: RawEventStore;
}

export function createApp(d: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind ALB / API Gateway
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(requestId);
  app.use(pinoHttp({ logger: d.logger, genReqId: (req) => (req as express.Request).requestId, autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false } }));
  app.use(metricsTimer);

  // ---- Ops endpoints (no auth) ----
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const checks = await Promise.allSettled([d.db.query('SELECT 1'), d.redis.ping()]);
    const [db, redis] = checks.map((c) => (c.status === 'fulfilled' ? 'up' : 'down'));
    const ok = db === 'up' && redis === 'up';
    res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'degraded', db, redis });
  });
  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', promRegistry.contentType);
    res.send(await promRegistry.metrics());
  });
  const doc = buildOpenApiDocument();
  app.get('/openapi.json', (_req, res) => res.json(doc));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(doc));

  // ---- Public API ----
  app.use('/v1/auth', tenantRateLimit(d.rateLimiter), authRoutes(d.auth));

  // ---- Authenticated, tenant-scoped API ----
  const secured = express.Router();
  secured.use(authenticate(d.auth), tenantRateLimit(d.rateLimiter));
  secured.use('/users', usersRoutes(d.users));
  secured.use('/clusters', clustersRoutes(d.clusters));
  secured.use('/metrics', metricsRoutes(d.metrics));
  secured.use('/costs', costsRoutes(d.costs));
  secured.use('/reports', reportsRoutes(d.reports));
  secured.use('/raw-events', rawEventsRoutes(d.rawEvents));
  app.use('/v1', secured);

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` } }));
  app.use(errorHandler(d.logger));
  return app;
}
