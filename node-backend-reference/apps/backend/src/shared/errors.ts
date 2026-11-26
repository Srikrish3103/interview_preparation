/**
 * TOPIC: DRY error handling.
 * One error hierarchy; one Express middleware (api/error-handler.ts) turns these into HTTP responses.
 * Services throw domain errors — they never know about HTTP status codes directly... except via `status`.
 */
export class AppError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(details: unknown) {
    super('Request validation failed', 400, 'VALIDATION_ERROR', details);
  }
}
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
  }
}
export class NotFoundError extends AppError {
  constructor(entity: string) {
    super(`${entity} not found`, 404, 'NOT_FOUND');
  }
}
export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, 'CONFLICT');
  }
}
export class TooManyRequestsError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super('Rate limit exceeded', 429, 'RATE_LIMITED');
  }
}
/** Errors that are worth retrying (network blips, 5xx from a dependency). */
export class TransientError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'TransientError';
  }
}
