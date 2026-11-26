/**
 * TOPIC: Monitoring with Prometheus metrics (RED method: Rate, Errors, Duration).
 * GET /metrics exposes these; Grafana/CloudWatch alarms are built on top.
 */
import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [registry],
});

export const eventsProcessed = new client.Counter({
  name: 'worker_events_processed_total',
  help: 'Events processed by the worker',
  labelNames: ['outcome'] as const, // success | duplicate | retried | dead_lettered
  registers: [registry],
});

export const cacheHits = new client.Counter({
  name: 'cache_requests_total',
  help: 'Cache lookups',
  labelNames: ['result'] as const, // hit | miss
  registers: [registry],
});
