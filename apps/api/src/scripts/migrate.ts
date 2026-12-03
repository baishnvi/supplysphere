import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { closePool, pool } from '../db';
import { logger } from '../lib/logger';

async function migrate(): Promise<void> {
  const migrationsDir = path.resolve(__dirname, '../../migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM schema_migrations WHERE filename = $1',
        [file],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error(
            `Migration ${file} has changed after it was applied. Create a new migration instead of editing history.`,
          );
        }
        logger.info({ file }, 'Migration already applied');
        continue;
      }
      logger.info({ file }, 'Applying migration');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
        logger.info({ file }, 'Migration applied');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client.release();
  }
}

migrate()
  .then(async () => {
    logger.info('Database migrations complete');
    await closePool();
  })
  .catch(async (error) => {
    logger.fatal({ err: error }, 'Migration failed');
    await closePool();
    process.exit(1);
  });
