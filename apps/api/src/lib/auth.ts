import crypto from 'node:crypto';
import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { config } from '../config';
import { UnauthorizedError } from './errors';

export type Role =
  | 'ADMIN'
  | 'PROCUREMENT_OFFICER'
  | 'SUPPLIER'
  | 'WAREHOUSE_OPERATOR'
  | 'PRODUCTION_PLANNER'
  | 'QUALITY_INSPECTOR'
  | 'FINANCE_OFFICER';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  plantId: string | null;
  warehouseId: string | null;
  supplierId: string | null;
  approvalLimit: number;
  tokenVersion: number;
}

interface AccessTokenPayload {
  sub: string;
  role: Role;
  tokenVersion: number;
  jti: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signAccessToken(user: AuthUser): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
    tokenVersion: user.tokenVersion,
    jti: crypto.randomUUID(),
  };
  const options: SignOptions = {
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    issuer: 'supplysphere',
    audience: 'supplysphere-web',
  };
  return jwt.sign(payload, config.JWT_ACCESS_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    return jwt.verify(token, config.JWT_ACCESS_SECRET, {
      issuer: 'supplysphere',
      audience: 'supplysphere-web',
    }) as AccessTokenPayload;
  } catch {
    throw new UnauthorizedError('Access token is invalid or expired');
  }
}

export function generateRefreshToken(): { token: string; hash: string; expiresAt: Date } {
  const token = crypto.randomBytes(48).toString('base64url');
  const hash = hashToken(token);
  const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  return { token, hash, expiresAt };
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie('supplysphere_refresh', token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/api/v1/auth',
    expires: expiresAt,
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie('supplysphere_refresh', {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/api/v1/auth',
  });
}

export function timingSafeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return crypto.timingSafeEqual(bufferA, bufferB);
}
