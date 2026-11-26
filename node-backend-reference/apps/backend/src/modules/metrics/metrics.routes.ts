import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { z } from '../../shared/zod.js';
import { IngestBody, IngestResponse } from './metrics.schemas.js';
import type { MetricsService } from './metrics.service.js';

const IdempotencyHeaders = z.object({ 'idempotency-key': z.string().min(8).max(128).optional() });

registry.registerPath({
  method: 'post', path: '/v1/metrics', tags: ['Metrics'], security: [{ [bearerAuth.name]: [] }],
  summary: 'Ingest usage records (async; processed by the worker)',
  request: { headers: IdempotencyHeaders, body: { content: { 'application/json': { schema: IngestBody } } } },
  responses: {
    202: { description: 'Accepted for processing', content: { 'application/json': { schema: IngestResponse } } },
    422: { description: 'Unknown cluster or idempotency mismatch' },
  },
});

export function metricsRoutes(svc: MetricsService): Router {
  const r = Router();
  r.post('/', validate({ body: IngestBody }), asyncHandler(async (req, res) => {
    const key = req.header('idempotency-key') ?? undefined;
    const keyCheck = IdempotencyHeaders.safeParse({ 'idempotency-key': key });
    if (!keyCheck.success) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Idempotency-Key must be 8-128 chars' } });
    const result = await svc.ingest(requireAuth(req).tenantId, input(req, 'body', IngestBody), key);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  }));
  return r;
}
