/**
 * TOPIC: Input validation (zod) + password hashing (bcrypt) + JWT.
 * Mirrors: apps/backend/src/modules/auth/auth.service.ts and auth.schemas.ts
 *
 * Validate every request body before business code runs.
 * Store a bcrypt hash, never the password.
 * Pin the JWT algorithm when verifying: never trust the token's own header.
 */

import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

export const SignupBody = z.object({
  tenantName: z.string().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
});

export const hashPassword = (password: string) => bcrypt.hash(password, 10);
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

const JWT_SECRET = process.env.JWT_SECRET ?? 'change-me-to-a-long-random-value-32chars';

export function issueToken(userId: string, tenantId: string, role: string): string {
  return jwt.sign({ sub: userId, tid: tenantId, role }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
}

export function verifyToken(token: string): jwt.JwtPayload {
  return jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
}
