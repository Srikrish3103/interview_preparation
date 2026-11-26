import { z } from '../../shared/zod.js';

export const SignupBody = z
  .object({
    tenantName: z.string().trim().min(2).max(100).openapi({ example: 'Acme Corp' }),
    email: z.string().trim().toLowerCase().email().openapi({ example: 'admin@acme.dev' }),
    password: z.string().min(8).max(128).openapi({ example: 'S3cure-pass!' }),
  })
  .openapi('SignupBody');

export const LoginBody = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(1),
  })
  .openapi('LoginBody');

export const TokenResponse = z
  .object({
    accessToken: z.string(),
    tokenType: z.literal('Bearer'),
    expiresIn: z.string(),
    tenantId: z.string().uuid(),
    userId: z.string().uuid(),
    role: z.enum(['admin', 'member']),
  })
  .openapi('TokenResponse');
