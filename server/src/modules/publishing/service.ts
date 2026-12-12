import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { getPublishProvider } from './providers/index.js';
import { enqueuePublishJob, removeQueuedJob } from './queue.js';
import { addPostEvent, JOB_COLS, recomputePostPublishStatus } from './repo.js';

export interface PublishRequestInput {
  mode: 'now' | 'schedule';
  scheduledAt?: Date;
}

/**
 * Create publish jobs (one per platform) for an APPROVED post and hand them to the queue.
 * Duplicate protection layers:
 *   1. HTTP Idempotency-Key header (replays the first response)        – middleware
 *   2. deterministic idempotency_key + partial unique index in Postgres – here
 *   3. BullMQ jobId = publish_jobs.id                                   – queue.ts
 *   4. worker skips already-published jobs; provider dedupes by key     – processor / provider
 */
export async function requestPublish(userId: string, postId: string, input: PublishRequestInput) {
  const scheduledFor = input.mode === 'schedule' ? input.scheduledAt! : null;
  if (scheduledFor && scheduledFor.getTime() < Date.now() + 30_000) {
    throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled time must be at least 30 seconds in the future');
  }

  const { jobsToEnqueue, created } = await withTransaction(async (tx) => {
    const { rows } = await tx.query(
      `SELECT id, version, platforms, approval_status, approved_version FROM posts
       WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [postId, userId],
    );
    const post = rows[0];
    if (!post) throw notFound('Post');
    if (post.approval_status !== 'approved' || post.approved_version !== post.version) {
      throw conflict('NOT_APPROVED', 'This post must be explicitly approved before it can be published');
    }

    const toEnqueue: { id: string; scheduled_for: Date | null; max_attempts: number }[] = [];
    let createdCount = 0;
    for (const platform of post.platforms as string[]) {
      const active = await tx.query(
        `SELECT id, status, scheduled_for, max_attempts FROM publish_jobs
         WHERE post_id = $1 AND platform = $2 AND status <> 'cancelled'`,
        [postId, platform],
      );
      const existing = active.rows[0];
      if (existing) {
        // Already queued/processing/published → idempotent no-op.
        // A scheduled job asked to go "now", or a scheduled job re-timed, is moved instead of duplicated.
        if (existing.status === 'scheduled') {
          await tx.query(
            `UPDATE publish_jobs SET status = $2, scheduled_for = $3, updated_at = now() WHERE id = $1`,
            [existing.id, scheduledFor ? 'scheduled' : 'queued', scheduledFor],
          );
          toEnqueue.push({ id: existing.id, scheduled_for: scheduledFor, max_attempts: existing.max_attempts });
        }
        continue;
      }
      const generation = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM publish_jobs WHERE post_id = $1 AND platform = $2 AND status = 'cancelled'`,
        [postId, platform],
      );
      const key = `pub:${postId}:${platform}:v${post.version}:g${generation.rows[0].n}`;
      const ins = await tx.query(
        `INSERT INTO publish_jobs (post_id, platform, post_version, idempotency_key, status, provider, max_attempts, scheduled_for)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING
         RETURNING id, scheduled_for, max_attempts`,
        [postId, platform, post.version, key, scheduledFor ? 'scheduled' : 'queued', getPublishProvider().name, env.PUBLISH_MAX_ATTEMPTS, scheduledFor],
      );
      if (ins.rows[0]) {
        toEnqueue.push(ins.rows[0]);
        createdCount++;
      }
    }

    if (toEnqueue.length) {
      await addPostEvent(tx, {
        postId,
        version: post.version,
        actorId: userId,
        action: scheduledFor ? 'scheduled' : 'publish_requested',
        comment: scheduledFor ? `Scheduled for ${scheduledFor.toISOString()}` : 'Publish now requested',
        meta: { platforms: post.platforms },
      });
    }
    await recomputePostPublishStatus(tx, postId);
    return { jobsToEnqueue: toEnqueue, created: createdCount };
  });

  // Enqueue AFTER commit so the worker never sees a job row that doesn't exist yet.
  // If Redis is down here, the rows stay queued/scheduled and the reconciler enqueues them later.
  for (const row of jobsToEnqueue) {
    try {
      await enqueuePublishJob(row, { replace: true });
    } catch (err) {
      logger.error({ err, jobId: row.id }, 'Enqueue failed; reconciler will retry');
    }
  }
  return { created, updated: jobsToEnqueue.length - created, jobs: await listJobsForPost(postId) };
}

export async function cancelSchedule(userId: string, postId: string) {
  const cancelled = await withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT id, version FROM posts WHERE id=$1 AND user_id=$2 FOR UPDATE', [postId, userId]);
    if (!rows[0]) throw notFound('Post');
    const res = await tx.query<{ id: string }>(
      `UPDATE publish_jobs SET status = 'cancelled', updated_at = now()
       WHERE post_id = $1 AND status = 'scheduled' RETURNING id`,
      [postId],
    );
    if (res.rowCount === 0) throw conflict('NOTHING_SCHEDULED', 'There are no scheduled jobs to cancel');
    await recomputePostPublishStatus(tx, postId);
    await addPostEvent(tx, { postId, version: rows[0].version, actorId: userId, action: 'schedule_cancelled' });
    return res.rows.map((r) => r.id);
  });
  await Promise.all(cancelled.map((id) => removeQueuedJob(id).catch(() => undefined)));
  return { cancelled: cancelled.length };
}

/** Manual retry of a job that exhausted its automatic retries. */
export async function retryJob(userId: string, jobId: string) {
  const row = await withTransaction(async (tx) => {
    const { rows } = await tx.query(
      `SELECT j.id, j.status, j.post_id, j.post_version, j.max_attempts, j.platform,
              p.approval_status, p.approved_version, p.version
       FROM publish_jobs j JOIN posts p ON p.id = j.post_id
       WHERE j.id = $1 AND p.user_id = $2 FOR UPDATE OF j`,
      [jobId, userId],
    );
    const job = rows[0];
    if (!job) throw notFound('Job');
    if (job.status !== 'failed') throw conflict('NOT_FAILED', `Only failed jobs can be retried (job is ${job.status})`);
    if (job.approval_status !== 'approved' || job.approved_version !== job.post_version || job.version !== job.post_version) {
      throw conflict('NOT_APPROVED', 'The post changed or is no longer approved; re-approve and publish again');
    }
    await tx.query(
      `UPDATE publish_jobs SET status='queued', last_error=NULL, completed_at=NULL, scheduled_for=NULL, updated_at=now() WHERE id=$1`,
      [jobId],
    );
    await recomputePostPublishStatus(tx, job.post_id);
    await addPostEvent(tx, { postId: job.post_id, version: job.post_version, actorId: userId, action: 'retried', meta: { platform: job.platform } });
    return { id: job.id as string, scheduled_for: null, max_attempts: job.max_attempts as number };
  });
  await enqueuePublishJob(row, { replace: true });
  return getJob(userId, jobId);
}

export async function listJobsForPost(postId: string) {
  const { rows } = await pool.query(`SELECT ${JOB_COLS} FROM publish_jobs j WHERE j.post_id = $1 ORDER BY j.created_at, j.platform`, [postId]);
  return rows;
}

export async function getJob(userId: string, jobId: string) {
  const { rows } = await pool.query(
    `SELECT ${JOB_COLS}, p.topic AS "postTopic", b.name AS "businessName"
     FROM publish_jobs j JOIN posts p ON p.id = j.post_id JOIN businesses b ON b.id = p.business_id
     WHERE j.id = $1 AND p.user_id = $2`,
    [jobId, userId],
  );
  if (!rows[0]) throw notFound('Job');
  const attempts = await pool.query(
    `SELECT attempt_no AS "attemptNo", outcome, error, duration_ms AS "durationMs", created_at AS "createdAt"
     FROM job_attempts WHERE job_id = $1 ORDER BY created_at`,
    [jobId],
  );
  return { ...rows[0], attemptLog: attempts.rows };
}
