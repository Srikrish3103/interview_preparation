import pg from 'pg';
import { loadEnv, type Env } from '../src/config/env.js';
import { buildContainer, type Container } from '../src/container.js';
import { createApp } from '../src/api/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { InMemoryBus } from '../src/messaging/memory-bus.js';
import { InMemoryRawEventStore } from '../src/modules/raw-events/raw-event-store.js';
import { createLogger } from '../src/observability/logger.js';
import type { PricingProvider } from '../src/integrations/pricing.js';

const PG_HOST = process.env.TEST_PG_HOST ?? 'localhost:5432';
const PG_SUPER = process.env.TEST_PG_SUPER ?? 'postgres:postgres';
const DB_NAME = 'costtracker_test';

export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    DATABASE_ADMIN_URL: `postgres://${PG_SUPER}@${PG_HOST}/${DB_NAME}`,
    DATABASE_URL: `postgres://app_user:app_user@${PG_HOST}/${DB_NAME}`,
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
    RATE_LIMIT_PER_MINUTE: '10000',
    MONGO_URL: '',
    MESSAGE_BUS: 'memory',
    WORKER_BASE_DELAY_MS: '1',
    STORAGE_LOCAL_DIR: './.test-reports',
    ...overrides,
  });
}

/** Fresh database per test file: drop, create, migrate. */
export async function resetDatabase(): Promise<void> {
  const admin = new pg.Client({ connectionString: `postgres://${PG_SUPER}@${PG_HOST}/postgres` });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  await admin.end();
  const pool = createPool(`postgres://${PG_SUPER}@${PG_HOST}/${DB_NAME}`, 1);
  await migrate(pool, () => {});
  await pool.end();
}

export interface TestContext {
  c: Container;
  bus: InMemoryBus;
  app: ReturnType<typeof createApp>;
}

export async function createTestContext(opts: { pricing?: PricingProvider; env?: Record<string, string> } = {}): Promise<TestContext> {
  const bus = new InMemoryBus();
  const env = testEnv(opts.env);
  const c = await buildContainer(env, 'api', {
    bus,
    rawEvents: new InMemoryRawEventStore(),
    pricing: opts.pricing,
    logger: createLogger('silent'),
  });
  await c.redis.flushdb();
  return { c, bus, app: createApp(c) };
}
