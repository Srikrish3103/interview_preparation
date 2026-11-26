import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { z } from '../../shared/zod.js';
import { requireRole } from '../auth/auth.middleware.js';
import { Cluster, ClusterIdParams, CreateClusterBody } from './clusters.schemas.js';
import type { ClustersService } from './clusters.service.js';

const security = [{ [bearerAuth.name]: [] }];
registry.registerPath({
  method: 'get', path: '/v1/clusters', tags: ['Clusters'], security,
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: z.object({ items: z.array(Cluster) }) } } } },
});
registry.registerPath({
  method: 'post', path: '/v1/clusters', tags: ['Clusters'], security, summary: 'Register a cluster (admin only)',
  request: { body: { content: { 'application/json': { schema: CreateClusterBody } } } },
  responses: { 201: { description: 'Created', content: { 'application/json': { schema: Cluster } } }, 403: { description: 'Not admin' }, 409: { description: 'Duplicate' } },
});
registry.registerPath({
  method: 'get', path: '/v1/clusters/{id}', tags: ['Clusters'], security, request: { params: ClusterIdParams },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: Cluster } } }, 404: { description: 'Not found' } },
});

export function clustersRoutes(svc: ClustersService): Router {
  const r = Router();
  r.get('/', asyncHandler(async (req, res) => {
    res.json({ items: await svc.list(requireAuth(req).tenantId) });
  }));
  r.post('/', requireRole('admin'), validate({ body: CreateClusterBody }), asyncHandler(async (req, res) => {
    res.status(201).json(await svc.create(requireAuth(req).tenantId, input(req, 'body', CreateClusterBody)));
  }));
  r.get('/:id', validate({ params: ClusterIdParams }), asyncHandler(async (req, res) => {
    res.json(await svc.get(requireAuth(req).tenantId, input(req, 'params', ClusterIdParams).id));
  }));
  return r;
}
