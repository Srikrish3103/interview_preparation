/**
 * TOPIC: Composition root / dependency injection (manual, no framework).
 * The ONLY place that knows concrete classes. Everything else depends on interfaces,
 * which is what lets tests swap Kafka for InMemoryBus, S3 for local disk, etc.
 */
import { Redis } from 'ioredis';
import { RedisCache } from './cache/cache.js';
import { RedisRateLimiter } from './cache/rate-limiter.js';
import type { Env } from './config/env.js';
import { createPool } from './db/pool.js';
import { FallbackPricing, HttpPricingClient, StaticPricing, type PricingProvider } from './integrations/pricing.js';
import { createMessageBus } from './messaging/factory.js';
import type { MessageBus } from './messaging/types.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { AuthService } from './modules/auth/auth.service.js';
import { ClustersRepository } from './modules/clusters/clusters.repository.js';
import { ClustersService } from './modules/clusters/clusters.service.js';
import { CostsRepository } from './modules/costs/costs.repository.js';
import { CostsService } from './modules/costs/costs.service.js';
import { IdempotencyRepository } from './modules/metrics/idempotency.repository.js';
import { MetricsService } from './modules/metrics/metrics.service.js';
import { InMemoryRawEventStore, MongoRawEventStore, type RawEventStore } from './modules/raw-events/raw-event-store.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { UsersService } from './modules/users/users.module.js';
import { createLogger, type Logger } from './observability/logger.js';
import { LocalReportStorage, S3ReportStorage } from './storage/report-storage.js';

export interface Overrides {
  bus?: MessageBus;
  rawEvents?: RawEventStore;
  pricing?: PricingProvider;
  logger?: Logger;
}

export async function buildContainer(env: Env, role: 'api' | 'worker', o: Overrides = {}) {
  const logger = o.logger ?? createLogger(env.LOG_LEVEL);
  const adminDb = createPool(env.DATABASE_ADMIN_URL, 2);
  const db = createPool(env.DATABASE_URL, 10);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });
  const bus = o.bus ?? (await createMessageBus(env, role));
  const rawEvents =
    o.rawEvents ?? (env.MONGO_URL ? await MongoRawEventStore.connect(env.MONGO_URL) : new InMemoryRawEventStore());
  const pricing =
    o.pricing ??
    (env.PRICING_API_URL
      ? new FallbackPricing(new HttpPricingClient(env.PRICING_API_URL, env.PRICING_API_TIMEOUT_MS), new StaticPricing(), (err) =>
          logger.warn({ err: String(err) }, 'pricing API failed, using static rates'),
        )
      : new StaticPricing());
  const cache = new RedisCache(redis, env.CACHE_TTL_SECONDS);
  const storage =
    env.STORAGE_DRIVER === 's3'
      ? new S3ReportStorage(env.S3_BUCKET, env.AWS_REGION, env.AWS_ENDPOINT_URL || undefined)
      : new LocalReportStorage(env.STORAGE_LOCAL_DIR);

  const clustersRepo = new ClustersRepository(db);
  const costsRepo = new CostsRepository(db);

  return {
    env,
    logger,
    adminDb,
    db,
    redis,
    bus,
    cache,
    pricing,
    rawEvents,
    rateLimiter: new RedisRateLimiter(redis, env.RATE_LIMIT_PER_MINUTE),
    auth: new AuthService(new AuthRepository(adminDb), env.JWT_SECRET, env.JWT_EXPIRES_IN),
    clusters: new ClustersService(clustersRepo),
    metrics: new MetricsService(clustersRepo, new IdempotencyRepository(db), rawEvents, bus),
    costs: new CostsService(costsRepo, cache),
    reports: new ReportsService(costsRepo, storage),
    users: new UsersService(db),
    async close() {
      await bus.close();
      await rawEvents.close();
      redis.disconnect();
      await Promise.all([db.end(), adminDb.end()]);
    },
  };
}
export type Container = Awaited<ReturnType<typeof buildContainer>>;
