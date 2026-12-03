import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '../config';
import { logger } from './logger';

let connection: IORedis | null = null;
let queue: Queue | null = null;

function getQueue(): Queue | null {
  if (!config.queueEnabled) return null;
  if (!queue) {
    connection = new IORedis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    connection.on('error', (error) => logger.warn({ err: error }, 'Redis connection error'));
    queue = new Queue('supplysphere-jobs', { connection });
  }
  return queue;
}

export async function enqueueJob(
  name: string,
  payload: Record<string, unknown>,
  options: { jobId?: string } = {},
): Promise<void> {
  const q = getQueue();
  if (!q) {
    logger.info({ name }, 'Queue disabled; job not enqueued');
    return;
  }
  try {
    await q.add(name, payload, {
      jobId: options.jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    });
  } catch (error) {
    // Queue outages must not roll back committed business transactions.
    logger.error({ err: error, name }, 'Failed to enqueue background job');
  }
}

export async function closeQueue(): Promise<void> {
  if (queue) await queue.close();
  if (connection) connection.disconnect();
}
