import { Worker } from 'bullmq';
import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import { processPublishJob } from './processor.js';
import { getPublishProvider } from './providers/index.js';
import { createRedis, enqueuePublishJob, getPublishQueue, PUBLISH_QUEUE, type PublishJobData } from './queue.js';

export function startPublishWorker() {
  const deps = { db: pool, provider: getPublishProvider() };
  const worker = new Worker<PublishJobData>(
    PUBLISH_QUEUE,
    async (job) =>
      processPublishJob(deps, job.data.publishJobId, {
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts ?? 1,
      }),
    {
      connection: createRedis('postpilot-worker'),
      concurrency: env.WORKER_CONCURRENCY,
      // a job whose lock isn't renewed (crashed worker) is retried instead of being lost
      stalledInterval: 30_000,
      maxStalledCount: 2,
    },
  );
  worker.on('completed', (job, result) => logger.info({ jobId: job.id, result }, 'Publish job completed'));
  worker.on('failed', (job, err) =>
    logger.warn({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Publish job attempt failed'),
  );
  worker.on('error', (err) => logger.error({ err }, 'Worker error'));

  const reconcileTimer = setInterval(() => void reconcile().catch((err) => logger.error({ err }, 'Reconcile failed')), 60_000);
  void reconcile().catch((err) => logger.error({ err }, 'Reconcile failed'));

  logger.info({ provider: deps.provider.name, concurrency: env.WORKER_CONCURRENCY }, 'Publish worker started');
  return {
    worker,
    async close() {
      clearInterval(reconcileTimer);
      await worker.close();
    },
  };
}

/**
 * Self-healing: Postgres is the source of truth. If a job is queued/scheduled in the DB but missing from
 * Redis (enqueue failed after commit, Redis was flushed, free-tier instance restarted), put it back.
 * Jobs stuck in "processing" for >10 min (worker died mid-call) are re-queued too. Re-enqueueing is safe
 * because the processor + provider are idempotent.
 */
export async function reconcile() {
  const { rows } = await pool.query(
    `SELECT id, scheduled_for, max_attempts, status FROM publish_jobs
     WHERE (status IN ('queued','scheduled') AND updated_at < now() - interval '30 seconds')
        OR (status = 'processing' AND started_at < now() - interval '10 minutes')
     LIMIT 200`,
  );
  const q = getPublishQueue();
  let repaired = 0;
  for (const row of rows) {
    const existing = await q.getJob(row.id);
    const state = existing ? await existing.getState() : 'missing';
    if (['waiting', 'delayed', 'active', 'prioritized'].includes(state)) continue;
    if (row.status === 'processing') {
      await pool.query(`UPDATE publish_jobs SET status='queued', updated_at=now() WHERE id=$1`, [row.id]);
    }
    await enqueuePublishJob(row, { replace: true });
    repaired++;
  }
  if (repaired) logger.warn({ repaired }, 'Reconciler re-enqueued publish jobs');
  return repaired;
}
