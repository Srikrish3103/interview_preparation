/** Worker entrypoint: a separate process/container that only consumes the queue (scales independently of the API). */
import { loadEnv } from '../config/env.js';
import { buildContainer } from '../container.js';
import { startConsumers } from './consumers.js';

const env = loadEnv();
const c = await buildContainer(env, 'worker');
await startConsumers(c);
c.logger.info({ bus: c.bus.name }, 'worker started');

const shutdown = async () => {
  await c.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
