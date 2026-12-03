import type { PoolClient } from 'pg';
import { pool } from '../db';
import { logger } from './logger';

interface AuditParams {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string;
  ipAddress?: string;
  client?: PoolClient;
}

export async function writeAudit(params: AuditParams): Promise<void> {
  const executor = params.client ?? pool;
  try {
    await executor.query(
      `INSERT INTO audit_logs
        (actor_id, action, entity_type, entity_id, before_data, after_data, request_id, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        params.actorId,
        params.action,
        params.entityType,
        params.entityId,
        params.before === undefined ? null : JSON.stringify(params.before),
        params.after === undefined ? null : JSON.stringify(params.after),
        params.requestId ?? null,
        params.ipAddress ?? null,
      ],
    );
  } catch (error) {
    // Auditing must never mask the primary business result, but it must be visible.
    logger.error({ err: error, action: params.action, entityId: params.entityId }, 'Audit write failed');
  }
}
