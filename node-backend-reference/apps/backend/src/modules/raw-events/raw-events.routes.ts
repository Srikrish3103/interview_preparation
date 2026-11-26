import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { z } from '../../shared/zod.js';
import type { RawEventStore } from './raw-event-store.js';

const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

registry.registerPath({
  method: 'get', path: '/v1/raw-events', tags: ['Raw events (MongoDB)'], security: [{ [bearerAuth.name]: [] }],
  request: { query: ListQuery },
  responses: { 200: { description: 'Most recent raw ingested payloads' } },
});

export function rawEventsRoutes(store: RawEventStore): Router {
  const r = Router();
  r.get('/', validate({ query: ListQuery }), asyncHandler(async (req, res) => {
    const { limit } = input(req, 'query', ListQuery);
    res.json({ items: await store.listRecent(requireAuth(req).tenantId, limit) });
  }));
  return r;
}
