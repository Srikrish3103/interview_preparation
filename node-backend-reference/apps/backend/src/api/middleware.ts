import type { ErrorRequestHandler, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import type { RedisRateLimiter } from '../cache/rate-limiter.js';
import type { Logger } from '../observability/logger.js';
import { httpRequestDuration } from '../observability/metrics.js';
import { AppError, TooManyRequestsError } from '../shared/errors.js';

/** Correlation id: reuse the caller's X-Request-Id or mint one; echoed back in the response. */
export const requestId: RequestHandler = (req, res, next) => {
  req.requestId = req.header('x-request-id') ?? randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
};

/** RED metrics: duration histogram labelled by route template (not raw URL -> bounded cardinality). */
export const metricsTimer: RequestHandler = (req, res, next) => {
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
    end({ method: req.method, route, status: String(res.statusCode) });
  });
  next();
};

export const tenantRateLimit =
  (limiter: RedisRateLimiter): RequestHandler =>
  (req, res, next) => {
    const subject = req.auth?.tenantId ?? req.ip ?? 'anonymous';
    limiter
      .hit(subject)
      .then((r) => {
        res.setHeader('X-RateLimit-Remaining', String(r.remaining));
        if (!r.allowed) {
          res.setHeader('Retry-After', String(r.retryAfterSeconds));
          return next(new TooManyRequestsError(r.retryAfterSeconds));
        }
        next();
      })
      .catch(next);
  };

/** Single place that maps errors -> HTTP. Unknown errors become 500 without leaking internals. */
export const errorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (err, req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId: req.requestId } });
    }
    if ((err as { type?: string }).type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON body', requestId: req.requestId } });
    }
    logger.error({ err, requestId: req.requestId, path: req.path }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error', requestId: req.requestId } });
  };
