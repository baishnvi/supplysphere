import type { NextFunction, Request, Response } from 'express';
import { query } from '../db';
import { verifyAccessToken, type AuthUser, type Role } from '../lib/auth';
import { ForbiddenError, UnauthorizedError } from '../lib/errors';
import { asyncHandler } from '../lib/http';

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  plant_id: string | null;
  warehouse_id: string | null;
  supplier_id: string | null;
  approval_limit: string;
  token_version: number;
  is_active: boolean;
}

export const authenticate = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    throw new UnauthorizedError('Bearer access token is required');
  }
  const token = header.slice(7).trim();
  if (!token) throw new UnauthorizedError('Bearer access token is required');

  const payload = verifyAccessToken(token);
  const result = await query<UserRow>(
    `SELECT id, email, full_name, role, plant_id, warehouse_id, supplier_id,
            approval_limit, token_version, is_active
     FROM users WHERE id = $1`,
    [payload.sub],
  );
  const row = result.rows[0];
  if (!row || !row.is_active) throw new UnauthorizedError('User account is not active');
  if (row.token_version !== payload.tokenVersion) {
    throw new UnauthorizedError('Session has been revoked. Please sign in again.');
  }

  const user: AuthUser = {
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
  req.authUser = user;
  next();
});

export function requireRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      next(new UnauthorizedError());
      return;
    }
    if (req.authUser.role === 'ADMIN') {
      next();
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      next(new ForbiddenError());
      return;
    }
    next();
  };
}

export function assertPlantAccess(user: AuthUser, plantId: string | null | undefined): void {
  if (user.role === 'ADMIN' || !plantId) return;
  if (user.plantId && user.plantId !== plantId) {
    throw new ForbiddenError('You do not have access to this plant');
  }
}

export function assertWarehouseAccess(user: AuthUser, warehouseId: string): void {
  if (user.role === 'ADMIN') return;
  if (user.role === 'WAREHOUSE_OPERATOR' && user.warehouseId && user.warehouseId !== warehouseId) {
    throw new ForbiddenError('You are restricted to your assigned warehouse');
  }
}

export function assertSupplierAccess(user: AuthUser, supplierId: string): void {
  if (user.role === 'ADMIN' || user.role === 'PROCUREMENT_OFFICER' || user.role === 'FINANCE_OFFICER') {
    return;
  }
  if (user.role === 'SUPPLIER' && user.supplierId !== supplierId) {
    throw new ForbiddenError('Supplier users can only access their own records');
  }
}
