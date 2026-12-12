import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { currentUser } from '../../auth/auth.js';
import { notFound } from '../../lib/errors.js';
import { getPublishQueue } from '../publishing/queue.js';
import { getJob, retryJob } from '../publishing/service.js';
import { JOB_COLS } from '../publishing/repo.js';

export const dashboardRouter = Router();

dashboardRouter.get('/stats', async (req, res) => {
  const userId = currentUser(req).id;
  const [posts, jobs, recent, upcoming, daily] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE approval_status='draft' AND publish_status IS NULL)::int AS "pendingApproval",
              count(*) FILTER (WHERE approval_status='approved' AND publish_status IS NULL)::int AS "approvedReady",
              count(*) FILTER (WHERE approval_status='rejected')::int AS rejected,
              count(*) FILTER (WHERE publish_status='scheduled')::int AS scheduled,
              count(*) FILTER (WHERE publish_status='published')::int AS published,
              count(*) FILTER (WHERE publish_status='failed')::int AS failed
       FROM posts WHERE user_id=$1`,
      [userId],
    ),
    pool.query(
      `SELECT j.status, count(*)::int AS n FROM publish_jobs j JOIN posts p ON p.id=j.post_id
       WHERE p.user_id=$1 AND j.status <> 'cancelled' GROUP BY j.status`,
      [userId],
    ),
    pool.query(
      `SELECT ${JOB_COLS}, p.topic AS "postTopic" FROM publish_jobs j JOIN posts p ON p.id=j.post_id
       WHERE p.user_id=$1 AND j.status <> 'cancelled' ORDER BY j.updated_at DESC LIMIT 8`,
      [userId],
    ),
    pool.query(
      `SELECT p.id, p.topic, p.platforms, p.scheduled_at AS "scheduledAt" FROM posts p
       WHERE p.user_id=$1 AND p.publish_status='scheduled' ORDER BY p.scheduled_at LIMIT 5`,
      [userId],
    ),
    pool.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              count(j.id) FILTER (WHERE j.status='published')::int AS published,
              count(j.id) FILTER (WHERE j.status='failed')::int AS failed
       FROM generate_series(current_date - 6, current_date, interval '1 day') d
       LEFT JOIN publish_jobs j ON date_trunc('day', j.completed_at) = d
         AND j.post_id IN (SELECT id FROM posts WHERE user_id=$1)
       GROUP BY d ORDER BY d`,
      [userId],
    ),
  ]);
  const jobsByStatus = { queued: 0, scheduled: 0, processing: 0, published: 0, failed: 0 } as Record<string, number>;
  for (const r of jobs.rows) jobsByStatus[r.status] = r.n;
  res.json({
    posts: posts.rows[0],
    jobs: jobsByStatus,
    failedJobs: jobsByStatus.failed,
    recentJobs: recent.rows,
    upcoming: upcoming.rows,
    last7Days: daily.rows,
  });
});

export const jobsRouter = Router();
jobsRouter.param('id', (_req, _res, next, id: string) => {
  next(z.string().uuid().safeParse(id).success ? undefined : notFound('Job'));
});

const JobListSchema = z.object({
  status: z.enum(['all', 'queued', 'scheduled', 'processing', 'published', 'failed', 'cancelled']).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

jobsRouter.get('/', async (req, res) => {
  const userId = currentUser(req).id;
  const f = JobListSchema.parse(req.query);
  const params: unknown[] = [userId, f.limit];
  let where = 'p.user_id = $1';
  if (f.status !== 'all') {
    params.push(f.status);
    where += ' AND j.status = $3';
  }
  const { rows } = await pool.query(
    `SELECT ${JOB_COLS}, p.topic AS "postTopic", b.name AS "businessName"
     FROM publish_jobs j JOIN posts p ON p.id=j.post_id JOIN businesses b ON b.id=p.business_id
     WHERE ${where} ORDER BY j.created_at DESC LIMIT $2`,
    params,
  );
  res.json({ jobs: rows });
});

jobsRouter.get('/:id', async (req, res) => {
  const userId = currentUser(req).id;
  const job = await getJob(userId, req.params.id);
  // live queue state straight from Redis, for debugging
  let queue: Record<string, unknown> | null = null;
  try {
    const qj = await getPublishQueue().getJob(job.id);
    if (qj) {
      queue = {
        state: await qj.getState(),
        attemptsMade: qj.attemptsMade,
        maxAttempts: qj.opts.attempts,
        delayMs: qj.opts.delay,
        timestamp: qj.timestamp,
        processedOn: qj.processedOn,
        finishedOn: qj.finishedOn,
        failedReason: qj.failedReason,
      };
    }
  } catch {
    queue = { state: 'unavailable' };
  }
  res.json({ job: { ...job, queue } });
});

jobsRouter.post('/:id/retry', async (req, res) => {
  const job = await retryJob(currentUser(req).id, req.params.id);
  res.json({ job });
});

/** MOCK provider's "social network" — proves what was published and that nothing was duplicated. */
export const mockFeedRouter = Router();
mockFeedRouter.get('/', async (req, res) => {
  const userId = currentUser(req).id;
  const { rows } = await pool.query(
    `SELECT m.id, m.platform, m.external_id AS "externalId", m.idempotency_key AS "idempotencyKey",
            m.payload->>'message' AS message, m.created_at AS "createdAt", p.id AS "postId", b.name AS "businessName"
     FROM mock_social_posts m
     JOIN publish_jobs j ON j.idempotency_key = m.idempotency_key
     JOIN posts p ON p.id = j.post_id JOIN businesses b ON b.id = p.business_id
     WHERE p.user_id = $1 ORDER BY m.created_at DESC LIMIT 100`,
    [userId],
  );
  res.json({ posts: rows, provider: 'mock' });
});
