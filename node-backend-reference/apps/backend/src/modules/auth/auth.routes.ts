import { Router } from 'express';
import { registry } from '../../api/openapi.js';
import { asyncHandler, input, validate } from '../../api/http.js';
import { LoginBody, SignupBody, TokenResponse } from './auth.schemas.js';
import type { AuthService } from './auth.service.js';

registry.registerPath({
  method: 'post',
  path: '/v1/auth/signup',
  tags: ['Auth'],
  summary: 'Create a tenant and its first admin user',
  request: { body: { content: { 'application/json': { schema: SignupBody } } } },
  responses: { 201: { description: 'Created', content: { 'application/json': { schema: TokenResponse } } }, 409: { description: 'Email taken' } },
});
registry.registerPath({
  method: 'post',
  path: '/v1/auth/login',
  tags: ['Auth'],
  summary: 'Log in and get a JWT',
  request: { body: { content: { 'application/json': { schema: LoginBody } } } },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: TokenResponse } } }, 401: { description: 'Bad credentials' } },
});

export function authRoutes(auth: AuthService): Router {
  const r = Router();
  r.post(
    '/signup',
    validate({ body: SignupBody }),
    asyncHandler(async (req, res) => {
      const b = input(req, 'body', SignupBody);
      res.status(201).json(await auth.signup(b.tenantName, b.email, b.password));
    }),
  );
  r.post(
    '/login',
    validate({ body: LoginBody }),
    asyncHandler(async (req, res) => {
      const b = input(req, 'body', LoginBody);
      res.json(await auth.login(b.email, b.password));
    }),
  );
  return r;
}
