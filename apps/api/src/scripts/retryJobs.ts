import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '../config';
import { closePool, query } from '../db';
import { logger } from '../lib/logger';

interface FailedJobRow {
  id: string;
  job_name: string;
  job_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
}

async function main(): Promise<void> {
  if (!config.queueEnabled) {
    logger.warn('QUEUE_ENABLED is false; refusing to retry jobs');
    return;
  }

  const failed = await query<FailedJobRow>(
    `SELECT id, job_name, job_id, payload, attempts
     FROM job_executions
     WHERE status = 'FAILED'
       AND updated_at > now() - interval '7 days'
     ORDER BY updated_at DESC
     LIMIT 100`,
  );

  if (failed.rows.length === 0) {
    logger.info('No failed jobs to retry');
    return;
  }

  const connection = new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue('supplysphere-jobs', { connection });
  try {
    for (const row of failed.rows) {
      const jobId = `retry-${row.job_id ?? row.id}-${Date.now()}`;
      await queue.add(row.job_name, row.payload, {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      });
      await query(`UPDATE job_executions SET status = 'RETRYING', updated_at = now() WHERE id = $1`, [row.id]);
      logger.info({ jobName: row.job_name, jobId }, 'Failed job requeued');
    }
  } finally {
    await queue.close();
    connection.disconnect();
    await closePool();
  }
}

main().catch(async (error) => {
  logger.error({ err: error }, 'Failed to retry background jobs');
  await closePool().catch(() => undefined);
  process.exit(1);
});
