/** TOPIC: AuthN (who are you?) + AuthZ / RBAC (what may you do?) as Express middleware. */
import type { RequestHandler } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import type { AuthContext, AuthService } from './auth.service.js';

export const authenticate =
  (auth: AuthService): RequestHandler =>
  (req, _res, next) => {
    const header = req.header('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return next(new UnauthorizedError('Missing bearer token'));
    try {
      req.auth = auth.verify(token);
      next();
    } catch (err) {
      next(err);
    }
  };

export const requireRole =
  (...roles: AuthContext['role'][]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) return next(new ForbiddenError(`Requires role: ${roles.join(' or ')}`));
    next();
  };
