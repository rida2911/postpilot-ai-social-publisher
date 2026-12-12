import { UnrecoverableError } from 'bullmq';
import type { Pool } from 'pg';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { addPostEvent, recomputePostPublishStatus } from './repo.js';
import { PublishError, type PublishProvider } from './providers/types.js';
import type { Platform } from '../../ai/types.js';

export interface ProcessorDeps {
  db: Pool;
  provider: PublishProvider;
}

export interface AttemptContext {
  /** failed attempts so far (BullMQ job.attemptsMade) */
  attemptsMade: number;
  maxAttempts: number;
}

export type ProcessOutcome =
  | { outcome: 'published'; externalId: string; deduplicated: boolean }
  | { outcome: 'skipped'; reason: string };

export function formatMessage(platform: Platform, caption: string, cta: string, hashtags: string[]) {
  const tags = hashtags.map((t) => `#${t}`).join(' ');
  const body = [caption.trim(), cta.trim()].filter(Boolean).join('\n\n');
  // Instagram convention: hashtags in a separate block. Facebook: fewer tags read better.
  const platformTags = platform === 'facebook' ? hashtags.slice(0, 5).map((t) => `#${t}`).join(' ') : tags;
  return platformTags ? `${body}\n\n${platformTags}` : body;
}

/**
 * Processes one publish job. Safe to run more than once for the same job (at-least-once delivery):
 *  1. already published → skip (idempotent)
 *  2. post must STILL be approved at the exact version this job was created for (defence in depth)
 *  3. atomically claim the job (status → processing) so two workers can't both run it
 *  4. call the provider with a stable idempotency key
 *  5. record the attempt; on error decide retry vs. final failure
 */
export async function processPublishJob(deps: ProcessorDeps, publishJobId: string, ctx: AttemptContext): Promise<ProcessOutcome> {
  const { db, provider } = deps;
  const { rows } = await db.query(
    `SELECT j.id, j.status, j.platform, j.post_version, j.idempotency_key, j.attempts,
            p.id AS post_id, p.caption, p.cta, p.hashtags, p.version, p.approval_status, p.approved_version
     FROM publish_jobs j JOIN posts p ON p.id = j.post_id WHERE j.id = $1`,
    [publishJobId],
  );
  const job = rows[0];
  if (!job) throw new UnrecoverableError(`publish job ${publishJobId} not found`);

  if (job.status === 'published' || job.status === 'cancelled') {
    await db.query(
      `INSERT INTO job_attempts (job_id, attempt_no, outcome, error) VALUES ($1, $2, 'skipped', $3)`,
      [job.id, job.attempts, `already ${job.status}`],
    );
    return { outcome: 'skipped', reason: `already ${job.status}` };
  }

  const stillApproved =
    job.approval_status === 'approved' && job.approved_version === job.post_version && job.version === job.post_version;
  if (!stillApproved) {
    await markFailed(db, job, 'Post is no longer approved for this version — publishing blocked', job.attempts);
    throw new UnrecoverableError('post not approved');
  }

  const claimed = await db.query<{ attempts: number }>(
    `UPDATE publish_jobs SET status = 'processing', attempts = attempts + 1, started_at = now(),
            next_retry_at = NULL, updated_at = now()
     WHERE id = $1 AND status IN ('queued', 'scheduled', 'processing')
     RETURNING attempts`,
    [job.id],
  );
  if (!claimed.rows[0]) return { outcome: 'skipped', reason: 'could not claim job' };
  const attemptNo = claimed.rows[0].attempts;
  await recomputePostPublishStatus(db, job.post_id);

  const started = Date.now();
  try {
    const result = await provider.publish({
      platform: job.platform,
      message: formatMessage(job.platform, job.caption, job.cta, job.hashtags),
      idempotencyKey: job.idempotency_key,
    });
    const ms = Date.now() - started;
    await db.query(
      `UPDATE publish_jobs SET status = 'published', external_post_id = $2, external_url = $3,
              last_error = NULL, completed_at = now(), updated_at = now() WHERE id = $1`,
      [job.id, result.externalId, result.url ?? null],
    );
    await db.query(
      `INSERT INTO job_attempts (job_id, attempt_no, outcome, duration_ms, error) VALUES ($1, $2, 'success', $3, $4)`,
      [job.id, attemptNo, ms, result.deduplicated ? 'provider returned existing post (idempotency key match)' : null],
    );
    await recomputePostPublishStatus(db, job.post_id);
    await addPostEvent(db, {
      postId: job.post_id,
      version: job.post_version,
      action: 'published',
      comment: `Published to ${job.platform}`,
      meta: { platform: job.platform, externalId: result.externalId, attempt: attemptNo, deduplicated: !!result.deduplicated },
    });
    return { outcome: 'published', externalId: result.externalId, deduplicated: !!result.deduplicated };
  } catch (err) {
    const ms = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    const retryable = err instanceof PublishError ? err.retryable : true;
    const isFinal = !retryable || ctx.attemptsMade + 1 >= ctx.maxAttempts;
    await db.query(
      `INSERT INTO job_attempts (job_id, attempt_no, outcome, error, duration_ms) VALUES ($1, $2, 'error', $3, $4)`,
      [job.id, attemptNo, message, ms],
    );
    if (isFinal) {
      await markFailed(db, job, message, attemptNo);
    } else {
      const backoff = env.PUBLISH_BACKOFF_MS * 2 ** ctx.attemptsMade;
      await db.query(
        `UPDATE publish_jobs SET status = 'queued', last_error = $2,
                next_retry_at = now() + ($3 || ' milliseconds')::interval, updated_at = now() WHERE id = $1`,
        [job.id, message, String(backoff)],
      );
      await recomputePostPublishStatus(db, job.post_id);
    }
    logger.warn({ jobId: job.id, platform: job.platform, attemptNo, isFinal, err: message }, 'Publish attempt failed');
    if (!retryable) throw new UnrecoverableError(message);
    throw err;
  }
}

async function markFailed(db: Pool, job: { id: string; post_id: string; platform: string; post_version: number }, message: string, attempt: number) {
  await db.query(
    `UPDATE publish_jobs SET status = 'failed', last_error = $2, completed_at = now(), next_retry_at = NULL,
            updated_at = now() WHERE id = $1`,
    [job.id, message],
  );
  await recomputePostPublishStatus(db, job.post_id);
  await addPostEvent(db, {
    postId: job.post_id,
    version: job.post_version,
    action: 'failed',
    comment: `Publishing to ${job.platform} failed: ${message}`,
    meta: { platform: job.platform, attempt },
  });
}
