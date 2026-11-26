/** Import `z` from here (not 'zod') so every schema gets `.openapi()` for OpenAPI generation. */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);
export { z };

export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date')
  .openapi({ example: '2026-11-01' });

export const Uuid = z.string().uuid();
