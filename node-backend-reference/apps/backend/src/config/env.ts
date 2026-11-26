/**
 * TOPIC: Configuration + validation (12-factor app).
 * All config comes from environment variables and is validated ONCE at startup with zod.
 * If something is missing/wrong the process fails fast instead of crashing later.
 */
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
  JWT_EXPIRES_IN: z.string().default('1h'),

  DATABASE_ADMIN_URL: z.string().url(),
  DATABASE_URL: z.string().url(),

  REDIS_URL: z.string().default('redis://localhost:6379'),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),

  MONGO_URL: z.string().optional().default(''),

  MESSAGE_BUS: z.enum(['memory', 'kafka', 'sqs', 'rabbitmq']).default('memory'),
  KAFKA_BROKERS: z.string().default('localhost:9092'),
  RABBITMQ_URL: z.string().default('amqp://guest:guest@localhost:5672'),
  AWS_REGION: z.string().default('ap-south-1'),
  AWS_ENDPOINT_URL: z.string().optional(),
  SQS_QUEUE_URL: z.string().optional().default(''),
  SQS_DLQ_URL: z.string().optional().default(''),
  SNS_TOPIC_ARN: z.string().optional().default(''),

  WORKER_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  WORKER_BASE_DELAY_MS: z.coerce.number().int().nonnegative().default(200),

  PRICING_API_URL: z.string().optional().default(''),
  PRICING_API_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./.reports'),
  S3_BUCKET: z.string().default('cost-reports'),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * On AWS the DB password comes from Secrets Manager as separate DB_* vars;
 * build the connection URLs from them if full URLs were not given.
 */
function withDerivedUrls(src: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (src.DATABASE_URL || !src.DB_HOST) return src;
  const host = `${src.DB_HOST}:${src.DB_PORT ?? '5432'}/${src.DB_NAME ?? 'costtracker'}`;
  const enc = encodeURIComponent;
  return {
    ...src,
    DATABASE_ADMIN_URL: src.DATABASE_ADMIN_URL ?? `postgres://${enc(src.DB_USER ?? 'postgres')}:${enc(src.DB_PASSWORD ?? '')}@${host}`,
    DATABASE_URL: `postgres://app_user:${enc(src.DB_APP_PASSWORD ?? 'app_user')}@${host}`,
  };
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(withDerivedUrls(source));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
