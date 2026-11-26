import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { z } from '../../shared/zod.js';
import { SummaryQuery, SummaryResponse, TopNamespace, TopQuery } from './costs.schemas.js';
import type { CostsService } from './costs.service.js';

const security = [{ [bearerAuth.name]: [] }];
registry.registerPath({
  method: 'get', path: '/v1/costs/summary', tags: ['Costs'], security, summary: 'Cost totals grouped by namespace/cluster/day (Redis-cached)',
  request: { query: SummaryQuery.innerType() },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: SummaryResponse } } } },
});
registry.registerPath({
  method: 'get', path: '/v1/costs/top-namespaces', tags: ['Costs'], security,
  request: { query: TopQuery.innerType() },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: z.object({ items: z.array(TopNamespace) }) } } } },
});

export function costsRoutes(svc: CostsService): Router {
  const r = Router();
  r.get('/summary', validate({ query: SummaryQuery }), asyncHandler(async (req, res) => {
    const q = input(req, 'query', SummaryQuery);
    const result = await svc.summary(requireAuth(req).tenantId, q.from, q.to, q.groupBy);
    res.setHeader('X-Cache', result.cached ? 'HIT' : 'MISS');
    res.json(result);
  }));
  r.get('/top-namespaces', validate({ query: TopQuery }), asyncHandler(async (req, res) => {
    const q = input(req, 'query', TopQuery);
    res.json({ items: await svc.topNamespaces(requireAuth(req).tenantId, q.from, q.to, q.limit) });
  }));
  return r;
}
