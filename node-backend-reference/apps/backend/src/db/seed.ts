/** Seeds a demo tenant (admin@demo.dev / password123) with 2 clusters and 30 days of costs. */
import { loadEnv } from '../config/env.js';
import { buildContainer } from '../container.js';
import { migrate } from './migrate.js';
import { InMemoryBus } from '../messaging/memory-bus.js';
import { startConsumers } from '../worker/consumers.js';

const env = loadEnv();
const bus = new InMemoryBus();
const c = await buildContainer(env, 'worker', { bus });
await migrate(c.adminDb);
await startConsumers(c);

const email = 'admin@demo.dev';
const existing = await c.adminDb.query('SELECT 1 FROM users WHERE email = $1', [email]);
if (existing.rowCount) {
  console.log('demo tenant already seeded; login with admin@demo.dev / password123');
} else {
  const { tenantId } = await c.auth.signup('Demo Corp', email, 'password123');
  const eks = await c.clusters.create(tenantId, { name: 'prod-eks', provider: 'aws', region: 'ap-south-1' });
  const gke = await c.clusters.create(tenantId, { name: 'staging-gke', provider: 'gcp', region: 'asia-south1' });
  const namespaces = ['payments', 'checkout', 'search', 'ml-inference', 'monitoring'];
  const records = [];
  for (let d = 29; d >= 0; d--) {
    const usageDate = new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    for (const [i, ns] of namespaces.entries()) {
      for (const cluster of [eks, gke]) {
        records.push({ clusterId: cluster.id, namespace: ns, usageDate, cpuCoreHours: 24 * (i + 1) * (cluster === eks ? 2 : 0.5), memoryGbHours: 96 * (i + 1) });
      }
    }
  }
  for (let i = 0; i < records.length; i += 500) await c.metrics.ingest(tenantId, { source: 'seed', records: records.slice(i, i + 500) });
  await bus.drain();
  console.log(`seeded ${records.length} usage records. login: admin@demo.dev / password123`);
}
await c.close();
