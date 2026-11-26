/**
 * Users inside a tenant (admin invites members). Shows RBAC + RLS on INSERT:
 * the WITH CHECK policy rejects a row whose tenant_id differs from app.tenant_id.
 */
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { asyncHandler, input, requireAuth, validate } from '../../api/http.js';
import { bearerAuth, registry } from '../../api/openapi.js';
import { withTenant, type Db } from '../../db/pool.js';
import { ConflictError } from '../../shared/errors.js';
import { z } from '../../shared/zod.js';
import { requireRole } from '../auth/auth.middleware.js';

export const CreateUserBody = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(8).max(128),
    role: z.enum(['admin', 'member']).default('member'),
  })
  .openapi('CreateUserBody');

const User = z.object({ id: z.string().uuid(), email: z.string(), role: z.enum(['admin', 'member']) }).openapi('User');

const security = [{ [bearerAuth.name]: [] }];
registry.registerPath({ method: 'get', path: '/v1/users', tags: ['Users'], security, responses: { 200: { description: 'OK', content: { 'application/json': { schema: z.object({ items: z.array(User) }) } } } } });
registry.registerPath({
  method: 'post', path: '/v1/users', tags: ['Users'], security, summary: 'Invite a user to your tenant (admin only)',
  request: { body: { content: { 'application/json': { schema: CreateUserBody } } } },
  responses: { 201: { description: 'Created', content: { 'application/json': { schema: User } } } },
});

export class UsersService {
  constructor(private readonly db: Db) {}

  list(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) => (await tx.query('SELECT id, email, role FROM users ORDER BY email')).rows);
  }

  async create(tenantId: string, body: z.infer<typeof CreateUserBody>) {
    const hash = await bcrypt.hash(body.password, 10);
    try {
      return await withTenant(this.db, tenantId, async (tx) => {
        const { rows } = await tx.query(
          'INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, email, role',
          [tenantId, body.email, hash, body.role],
        );
        return rows[0];
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictError('Email already registered');
      throw err;
    }
  }
}

export function usersRoutes(svc: UsersService): Router {
  const r = Router();
  r.get('/', asyncHandler(async (req, res) => res.json({ items: await svc.list(requireAuth(req).tenantId) })));
  r.post('/', requireRole('admin'), validate({ body: CreateUserBody }), asyncHandler(async (req, res) => {
    res.status(201).json(await svc.create(requireAuth(req).tenantId, input(req, 'body', CreateUserBody)));
  }));
  return r;
}
