import crypto from 'node:crypto';
import http from 'node:http';
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { config } from './config';
import { closePool, query } from './db';
import { runJob, type JobPayload } from './jobs';
import { logger } from './logger';
import { metrics } from './metrics';

const QUEUE_NAME = config.QUEUE_NAME;

const redis = new IORedis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  retryStrategy: (times) => Math.min(times * 500, 5000),
});
redis.on('error', (error) => logger.warn({ err: error }, 'Redis connection error'));

const queue = new Queue<JobPayload>(QUEUE_NAME, { connection: redis });

function idempotencyKey(job: Job<JobPayload>): string {
  return `${QUEUE_NAME}:${job.id ?? crypto.randomUUID()}`;
}

async function markRunning(job: Job<JobPayload>): Promise<void> {
  await query(
    `INSERT INTO job_executions
       (queue_name, job_name, job_id, status, attempts, payload, idempotency_key)
     VALUES ($1,$2,$3,'RUNNING',$4,$5::jsonb,$6)
     ON CONFLICT (idempotency_key) DO UPDATE
       SET status = 'RUNNING',
           attempts = EXCLUDED.attempts,
           error = NULL,
           updated_at = now()`,
    [
      QUEUE_NAME,
      job.name,
      String(job.id ?? ''),
      job.attemptsMade + 1,
      JSON.stringify(job.data ?? {}),
      idempotencyKey(job),
    ],
  );
}

async function markCompleted(job: Job<JobPayload>, result: Record<string, unknown>): Promise<void> {
  await query(
    `UPDATE job_executions
     SET status = 'COMPLETED', result = $2::jsonb, error = NULL, attempts = $3, updated_at = now()
     WHERE idempotency_key = $1`,
    [idempotencyKey(job), JSON.stringify(result ?? {}), job.attemptsMade],
  );
}

async function markFailed(job: Job<JobPayload>, error: Error): Promise<void> {
  const maxAttempts = job.opts.attempts ?? 1;
  const exhausted = job.attemptsMade >= maxAttempts;
  await query(
    `UPDATE job_executions
     SET status = $2, error = $3, attempts = $4, updated_at = now()
     WHERE idempotency_key = $1`,
    [idempotencyKey(job), exhausted ? 'FAILED' : 'RETRYING', error.message.slice(0, 4000), job.attemptsMade],
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const worker = new Worker<JobPayload, Record<string, unknown>>(
  QUEUE_NAME,
  async (job) => {
    const started = Date.now();
    logger.info({ jobId: job.id, jobName: job.name, attempt: job.attemptsMade + 1 }, 'Job started');
    await markRunning(job);
    try {
      const result = await withTimeout(runJob(job.name, job.data ?? {}), 60_000, job.name);
      logger.info(
        { jobId: job.id, jobName: job.name, durationMs: Date.now() - started },
        'Job completed',
      );
      return result;
    } catch (error) {
      logger.error(
        { err: error, jobId: job.id, jobName: job.name, durationMs: Date.now() - started },
        'Job failed',
      );
      throw error;
    }
  },
  {
    connection: redis,
    concurrency: config.WORKER_CONCURRENCY,
    lockDuration: 30_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  },
);

worker.on('completed', (job, result) => {
  metrics.increment('jobs_completed');
  metrics.observeDuration(Date.now() - (job.processedOn ?? Date.now()));
  void markCompleted(job, (result ?? {}) as Record<string, unknown>).catch((error) =>
    logger.error({ err: error, jobId: job.id }, 'Failed to persist job completion'),
  );
});

worker.on('failed', (job, error) => {
  metrics.increment('jobs_failed');
  if (!job) {
    logger.error({ err: error }, 'Job failed without a job reference');
    return;
  }
  void markFailed(job, error).catch((dbError) =>
    logger.error({ err: dbError, jobId: job.id }, 'Failed to persist job failure'),
  );
});

worker.on('error', (error) => {
  metrics.increment('worker_errors');
  logger.error({ err: error }, 'Worker error');
});

// Refresh low-stock alerts every five minutes. upsertJobScheduler is idempotent,
// so restarting the worker never duplicates the schedule.
void queue
  .upsertJobScheduler(
    'stock-alert-refresh',
    { every: 5 * 60 * 1000 },
    { name: 'recalculate-stock-alerts', data: { source: 'SCHEDULED' } },
  )
  .catch((error) => logger.error({ err: error }, 'Failed to register stock alert schedule'));

const healthServer = http.createServer(async (req, res) => {
  const url = req.url ?? '/';
  if (url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        service: 'supplysphere-worker',
        queue: QUEUE_NAME,
        concurrency: config.WORKER_CONCURRENCY,
        uptimeSeconds: Math.round(process.uptime()),
      }),
    );
    return;
  }

  if (url === '/ready') {
    let database = false;
    let redisReady = false;
    try {
      await query('SELECT 1');
      database = true;
    } catch (error) {
      logger.warn({ err: error }, 'Readiness database check failed');
    }
    try {
      redisReady = (await redis.ping()) === 'PONG';
    } catch (error) {
      logger.warn({ err: error }, 'Readiness Redis check failed');
    }
    const ready = database && redisReady;
    res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: ready ? 'ready' : 'degraded', database, redis: redisReady }));
    return;
  }

  if (url === '/metrics') {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(metrics.render());
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }));
});

healthServer.listen(config.WORKER_PORT, () => {
  logger.info(
    { port: config.WORKER_PORT, queue: QUEUE_NAME, concurrency: config.WORKER_CONCURRENCY },
    'SupplySphere worker started',
  );
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown started; waiting for active jobs to finish');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 25_000);
  forceExit.unref();

  try {
    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    await worker.close();
    await queue.close();
    await redis.quit();
    await closePool();
    logger.info('Graceful shutdown complete');
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled rejection');
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  void shutdown('uncaughtException');
});
