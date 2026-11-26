/**
 * TOPIC: Structured logging (observability).
 * JSON logs (pino) are searchable in CloudWatch / Loki / ELK. Always log requestId + tenantId
 * so one incident can be traced across API -> queue -> worker.
 */
import { pino, type Logger } from 'pino';

export function createLogger(level = process.env.LOG_LEVEL ?? 'info'): Logger {
  return pino({
    level,
    base: { service: process.env.SERVICE_NAME ?? 'cost-tracker' },
    redact: ['req.headers.authorization', 'password', '*.password'],
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
export type { Logger };
