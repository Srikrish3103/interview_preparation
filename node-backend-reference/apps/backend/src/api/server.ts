/**
 * API entrypoint. TOPIC: graceful shutdown.
 * On SIGTERM (ECS/K8s stopping the task): stop accepting connections, finish in-flight
 * requests, then close DB/Redis/broker. A hard timeout guarantees we exit.
 */
import { loadEnv } from '../config/env.js';
import { buildContainer } from '../container.js';
import { migrate } from '../db/migrate.js';
import { createApp } from './app.js';

const env = loadEnv();
const c = await buildContainer(env, 'api');
if (env.NODE_ENV !== 'production') await migrate(c.adminDb, (m) => c.logger.info(m)); // prod: run as a deploy step

const server = createApp(c).listen(env.PORT, () => c.logger.info({ port: env.PORT, bus: c.bus.name }, 'API listening'));

// In memory mode there is no separate worker process, so run the consumer in-process for local dev.
if (c.bus.name === 'memory') {
  const { startConsumers } = await import('../worker/consumers.js');
  await startConsumers(c);
  c.logger.warn('MESSAGE_BUS=memory: worker running inside the API process (dev only)');
}

const shutdown = (signal: string) => {
  c.logger.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close(async () => {
    await c.close();
    process.exit(0);
  });
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
