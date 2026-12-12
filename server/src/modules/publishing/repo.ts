import type { Db } from '../../db/pool.js';

export const JOB_COLS = `j.id, j.post_id AS "postId", j.platform, j.post_version AS "postVersion",
  j.idempotency_key AS "idempotencyKey", j.status, j.provider, j.attempts, j.max_attempts AS "maxAttempts",
  j.scheduled_for AS "scheduledFor", j.next_retry_at AS "nextRetryAt", j.last_error AS "lastError",
  j.external_post_id AS "externalPostId", j.external_url AS "externalUrl", j.started_at AS "startedAt",
  j.completed_at AS "completedAt", j.created_at AS "createdAt", j.updated_at AS "updatedAt"`;

/** Derive the post-level publishing status from its (non-cancelled) platform jobs. */
export async function recomputePostPublishStatus(db: Db, postId: string) {
  await db.query(
    `UPDATE posts p SET
       publish_status = agg.status,
       scheduled_at   = agg.next_scheduled,
       published_at   = CASE WHEN agg.status = 'published' THEN COALESCE(p.published_at, now()) ELSE p.published_at END,
       updated_at     = now()
     FROM (
       SELECT CASE
                WHEN count(*) = 0 THEN NULL
                WHEN bool_or(status = 'processing') THEN 'processing'
                WHEN bool_or(status = 'queued') THEN 'queued'
                WHEN bool_or(status = 'scheduled') THEN 'scheduled'
                WHEN bool_or(status = 'failed') THEN 'failed'
                ELSE 'published'
              END AS status,
              min(scheduled_for) FILTER (WHERE status = 'scheduled') AS next_scheduled
       FROM publish_jobs WHERE post_id = $1 AND status <> 'cancelled'
     ) agg
     WHERE p.id = $1`,
    [postId],
  );
}

export async function addPostEvent(
  db: Db,
  e: { postId: string; action: string; version?: number | null; actorId?: string | null; comment?: string | null; meta?: object },
) {
  await db.query(
    `INSERT INTO post_events (post_id, version, actor_id, action, comment, meta) VALUES ($1,$2,$3,$4,$5,$6)`,
    [e.postId, e.version ?? null, e.actorId ?? null, e.action, e.comment ?? null, e.meta ?? {}],
  );
}
