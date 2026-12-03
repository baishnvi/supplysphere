import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { query, withTransaction } from '../../db';
import {
  clearRefreshCookie,
  generateRefreshToken,
  hashPassword,
  hashToken,
  setRefreshCookie,
  signAccessToken,
  verifyPassword,
  type AuthUser,
  type Role,
} from '../../lib/auth';
import { writeAudit } from '../../lib/audit';
import { ConflictError, UnauthorizedError } from '../../lib/errors';
import { asyncHandler, sendData } from '../../lib/http';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

const router = Router();

const loginSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(200),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(200)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: Role;
  plant_id: string | null;
  warehouse_id: string | null;
  supplier_id: string | null;
  approval_limit: string;
  token_version: number;
  is_active: boolean;
}

function publicUser(row: UserRow): Record<string, unknown> {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    plantId: row.plant_id,
    warehouseId: row.warehouse_id,
    supplierId: row.supplier_id,
    approvalLimit: Number(row.approval_limit),
  };
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    plantId: row.plant_id,
    warehouseId: row.warehouse_id,
    supplierId: row.supplier_id,
    approvalLimit: Number(row.approval_limit),
    tokenVersion: row.token_version,
  };
}

const userColumns = `id, email, password_hash, full_name, role, plant_id, warehouse_id,
  supplier_id, approval_limit, token_version, is_active`;

router.post(
  '/login',
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const result = await query<UserRow>(`SELECT ${userColumns} FROM users WHERE email = $1`, [email]);
    const row = result.rows[0];
    const valid = row ? await verifyPassword(password, row.password_hash) : false;
    if (!row || !valid || !row.is_active) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const refresh = generateRefreshToken();
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.id, refresh.hash, refresh.expiresAt, req.header('user-agent') ?? null, req.ip ?? null],
      );
      await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
    });

    const authUser = toAuthUser(row);
    const accessToken = signAccessToken(authUser);
    setRefreshCookie(res, refresh.token, refresh.expiresAt);
    await writeAudit({
      actorId: row.id,
      action: 'AUTH_LOGIN',
      entityType: 'USER',
      entityId: row.id,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendData(res, { accessToken, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS, user: publicUser(row) });
  }),
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const token = (req.cookies as Record<string, string | undefined>).supplysphere_refresh;
    if (!token) throw new UnauthorizedError('Refresh token is missing');
    const tokenHash = hashToken(token);

    const rotated = await withTransaction(async (client) => {
      const tokenResult = await client.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        replaced_by_hash: string | null;
      }>(
        `SELECT id, user_id, expires_at, revoked_at, replaced_by_hash
         FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [tokenHash],
      );
      const stored = tokenResult.rows[0];
      if (!stored) throw new UnauthorizedError('Refresh token is invalid');

      if (stored.revoked_at) {
        // Reuse of a rotated token is treated as theft: revoke every session.
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [stored.user_id],
        );
        await client.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [
          stored.user_id,
        ]);
        throw new UnauthorizedError('Refresh token reuse detected. Please sign in again.');
      }
      if (new Date(stored.expires_at).getTime() < Date.now()) {
        throw new UnauthorizedError('Refresh token has expired');
      }

      const userResult = await client.query<UserRow>(
        `SELECT ${userColumns} FROM users WHERE id = $1 AND is_active = true`,
        [stored.user_id],
      );
      const user = userResult.rows[0];
      if (!user) throw new UnauthorizedError('User account is not active');

      const next = generateRefreshToken();
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now(), replaced_by_hash = $2 WHERE id = $1`,
        [stored.id, next.hash],
      );
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, next.hash, next.expiresAt, req.header('user-agent') ?? null, req.ip ?? null],
      );
      return { user, next };
    });

    setRefreshCookie(res, rotated.next.token, rotated.next.expiresAt);
    sendData(res, {
      accessToken: signAccessToken(toAuthUser(rotated.user)),
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      user: publicUser(rotated.user),
    });
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = (req.cookies as Record<string, string | undefined>).supplysphere_refresh;
    if (token) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
        [hashToken(token)],
      );
    }
    clearRefreshCookie(res);
    res.status(204).send();
  }),
);

router.post(
  '/logout-all',
  authenticate,
  asyncHandler(async (req, res) => {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [req.authUser!.id],
      );
      await client.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [
        req.authUser!.id,
      ]);
    });
    clearRefreshCookie(res);
    res.status(204).send();
  }),
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    sendData(res, req.authUser);
  }),
);

router.post(
  '/change-password',
  authenticate,
  validate({ body: changePasswordSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof changePasswordSchema>;
    if (body.currentPassword === body.newPassword) {
      throw new ConflictError('New password must differ from the current password');
    }
    const result = await query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [req.authUser!.id],
    );
    const row = result.rows[0];
    if (!row || !(await verifyPassword(body.currentPassword, row.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    const hash = await hashPassword(body.newPassword);
    await withTransaction(async (client) => {
      await client.query(
        'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2',
        [hash, req.authUser!.id],
      );
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.authUser!.id],
      );
    });
    clearRefreshCookie(res);
    await writeAudit({
      actorId: req.authUser!.id,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: req.authUser!.id,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    res.status(204).send();
  }),
);

export default router;
