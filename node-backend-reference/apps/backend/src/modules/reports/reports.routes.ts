import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { z } from '../../shared/zod.js';
import { requireRole } from '../auth/auth.middleware.js';
import { DateRange } from '../costs/costs.schemas.js';
import type { ReportsService } from './reports.service.js';

registry.registerPath({
  method: 'post', path: '/v1/reports/costs', tags: ['Reports'], security: [{ [bearerAuth.name]: [] }],
  summary: 'Generate a CSV cost report to S3/local storage (admin only)',
  request: { body: { content: { 'application/json': { schema: DateRange.innerType() } } } },
  responses: { 201: { description: 'Created', content: { 'application/json': { schema: z.object({ location: z.string(), rows: z.number() }) } } } },
});

export function reportsRoutes(svc: ReportsService): Router {
  const r = Router();
  r.post('/costs', requireRole('admin'), validate({ body: DateRange }), asyncHandler(async (req, res) => {
    const b = input(req, 'body', DateRange);
    res.status(201).json(await svc.generateCostReport(requireAuth(req).tenantId, b.from, b.to));
  }));
  return r;
}
