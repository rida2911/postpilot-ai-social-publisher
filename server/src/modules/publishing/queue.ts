import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

export const PUBLISH_QUEUE = 'publish-posts';

export interface PublishJobData {
  publishJobId: string;
}

/** BullMQ needs maxRetriesPerRequest=null on its connections (blocking commands). */
export function createRedis(name: string) {
  const conn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, connectionName: name });
  conn.on('error', (err) => logger.error({ err: err.message, name }, 'Redis connection error'));
  return conn;
}

let queue: Queue<PublishJobData> | null = null;
export function getPublishQueue() {
  if (!queue) {
    queue = new Queue<PublishJobData>(PUBLISH_QUEUE, {
      connection: createRedis('postpilot-queue'),
      defaultJobOptions: {
        removeOnComplete: { age: 7 * 24 * 3600, count: 5000 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
  }
  return queue;
}

export interface EnqueueRow {
  id: string;
  scheduled_for: Date | string | null;
  max_attempts: number;
}

/**
 * Enqueue (or re-enqueue) a publish job. The BullMQ jobId IS the publish_jobs.id, so BullMQ itself
 * refuses to hold two copies of the same job — the second layer of duplicate protection.
 */
export async function enqueuePublishJob(row: EnqueueRow, opts: { replace?: boolean } = {}) {
  const q = getPublishQueue();
  const existing = await q.getJob(row.id);
  if (existing) {
    const state = await existing.getState();
    if (!opts.replace && ['waiting', 'delayed', 'active', 'prioritized', 'waiting-children'].includes(state)) {
      return { enqueued: false, state };
    }
    if (state === 'active') return { enqueued: false, state };
    await existing.remove();
  }
  const delay = row.scheduled_for ? Math.max(0, new Date(row.scheduled_for).getTime() - Date.now()) : 0;
  await q.add(
    'publish',
    { publishJobId: row.id },
    {
      jobId: row.id,
      delay,
      attempts: row.max_attempts,
      backoff: { type: 'exponential', delay: env.PUBLISH_BACKOFF_MS },
    },
  );
  return { enqueued: true, state: delay > 0 ? 'delayed' : 'waiting' };
}

export async function removeQueuedJob(id: string) {
  const job = await getPublishQueue().getJob(id);
  if (!job) return;
  const state = await job.getState();
  if (state !== 'active') await job.remove();
}
