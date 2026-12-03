import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { config } from './config';
import { logger } from './logger';

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: 'supplysphere-worker',
});

pool.on('error', (error) => logger.error({ err: error }, 'Unexpected PostgreSQL pool error'));

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, values);
}

export async function closePool(): Promise<void> {
  await pool.end();
}
