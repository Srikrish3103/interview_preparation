/**
 * TOPIC: DRY Express helpers.
 *  - asyncHandler: forwards rejected promises to the error middleware (Express 4 does not).
 *  - validate: parses body/query/params with zod and REPLACES them with the typed, coerced result.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodTypeAny, z } from 'zod';
import { ValidationError } from '../shared/errors.js';
import type { AuthContext } from '../modules/auth/auth.service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
      validated?: { body?: unknown; query?: unknown; params?: unknown };
    }
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

type Part = 'body' | 'query' | 'params';

export const validate =
  (schemas: Partial<Record<Part, ZodTypeAny>>): RequestHandler =>
  (req, _res, next) => {
    const validated: Record<string, unknown> = {};
    for (const part of Object.keys(schemas) as Part[]) {
      const result = schemas[part]!.safeParse(req[part]);
      if (!result.success) {
        return next(new ValidationError(result.error.issues.map((i) => ({ path: [part, ...i.path].join('.'), message: i.message }))));
      }
      validated[part] = result.data;
    }
    req.validated = validated;
    next();
  };

/** Typed accessor for data put there by validate(). */
export function input<S extends ZodTypeAny>(req: Request, part: Part, _schema: S): z.infer<S> {
  return req.validated?.[part] as z.infer<S>;
}

export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw new Error('auth middleware missing on this route');
  return req.auth;
}
