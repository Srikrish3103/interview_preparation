/**
 * TOPIC: Authentication with JWT + bcrypt.
 *  - Passwords: bcrypt (salted, slow on purpose). Never store/log plain text.
 *  - Token claims: sub=userId, tid=tenantId, role. Tenant comes from the TOKEN, never from user input.
 *  - Login returns the same error for "no such user" and "wrong password" (no user enumeration).
 */
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { ConflictError, UnauthorizedError } from '../../shared/errors.js';
import type { AuthRepository, UserRow } from './auth.repository.js';

export interface AuthContext {
  userId: string;
  tenantId: string;
  role: 'admin' | 'member';
}

interface Claims {
  sub: string;
  tid: string;
  role: 'admin' | 'member';
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly jwtSecret: string,
    private readonly expiresIn: string,
    private readonly bcryptRounds = 10,
  ) {}

  async signup(tenantName: string, email: string, password: string) {
    const hash = await bcrypt.hash(password, this.bcryptRounds);
    try {
      const user = await this.repo.createTenantWithAdmin(tenantName, email, hash);
      return this.issueToken(user);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictError('Email already registered');
      throw err;
    }
  }

  async login(email: string, password: string) {
    const user = await this.repo.findUserByEmail(email);
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !ok) throw new UnauthorizedError('Invalid email or password');
    return this.issueToken(user);
  }

  verify(token: string): AuthContext {
    try {
      const c = jwt.verify(token, this.jwtSecret, { algorithms: ['HS256'] }) as Claims;
      return { userId: c.sub, tenantId: c.tid, role: c.role };
    } catch {
      throw new UnauthorizedError('Invalid or expired token');
    }
  }

  private issueToken(user: UserRow) {
    const claims: Claims = { sub: user.id, tid: user.tenant_id, role: user.role };
    const accessToken = jwt.sign(claims, this.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: this.expiresIn as jwt.SignOptions['expiresIn'],
    });
    return {
      accessToken,
      tokenType: 'Bearer' as const,
      expiresIn: this.expiresIn,
      tenantId: user.tenant_id,
      userId: user.id,
      role: user.role,
    };
  }
}
