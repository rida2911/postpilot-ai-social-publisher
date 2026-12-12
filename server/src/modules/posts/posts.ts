import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { currentUser } from '../../auth/auth.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { idempotent } from '../../lib/idempotency.js';
import { getContentModel } from '../../ai/models.js';
import { runContentPipeline, validateContent } from '../../ai/contentGraph.js';
import { runClaimRules } from '../../ai/claimRules.js';
import { LlmError } from '../../ai/llm.js';
import { DraftSchema, PLATFORMS, type ContentDraft, type Platform, type ValidationReport } from '../../ai/types.js';
import { getBusiness } from '../businesses/businesses.js';
import { addPostEvent } from '../publishing/repo.js';
import { cancelSchedule, listJobsForPost, requestPublish } from '../publishing/service.js';

const GenerateSchema = z.object({
  businessId: z.string().uuid(),
  topic: z.string().trim().min(3).max(300),
  audience: z.string().trim().min(2).max(200),
  tone: z.string().trim().min(2).max(40),
  platforms: z.array(z.enum(PLATFORMS)).min(1).transform((p) => [...new Set(p)]),
  extraInstructions: z.string().trim().max(500).optional().nullable(),
});

const EditSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  hashtags: z.array(z.string().max(100)).max(30).default([]),
  cta: z.string().trim().max(200).default(''),
  imageIdea: z.string().trim().max(500).optional().default(''),
  expectedVersion: z.number().int().positive().optional(),
});

const RegenerateSchema = z.object({ feedback: z.string().trim().max(500).optional().nullable() });
const ApproveSchema = z.object({ comment: z.string().trim().max(500).optional(), expectedVersion: z.number().int().positive().optional() });
const RejectSchema = z.object({ reason: z.string().trim().min(3, 'Please give a reason (min 3 characters)').max(500) });
const PublishSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('now') }),
  z.object({ mode: z.literal('schedule'), scheduledAt: z.coerce.date() }),
]);
const ListSchema = z.object({
  status: z
    .enum(['all', 'draft', 'approved', 'rejected', 'queued', 'scheduled', 'processing', 'published', 'failed'])
    .default('all'),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const POST_COLS = `p.id, p.business_id AS "businessId", b.name AS "businessName", p.topic, p.audience, p.tone,
  p.platforms, p.extra_instructions AS "extraInstructions", p.caption, p.hashtags, p.cta, p.image_idea AS "imageIdea",
  p.version, p.validation, p.ai_meta AS "aiMeta", p.approval_status AS "approvalStatus",
  p.approved_version AS "approvedVersion", p.approved_at AS "approvedAt", p.rejection_reason AS "rejectionReason",
  p.publish_status AS "publishStatus", p.scheduled_at AS "scheduledAt", p.published_at AS "publishedAt",
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

async function loadPost(userId: string, id: string) {
  const { rows } = await pool.query(
    `SELECT ${POST_COLS} FROM posts p JOIN businesses b ON b.id = p.business_id WHERE p.id = $1 AND p.user_id = $2`,
    [id, userId],
  );
  if (!rows[0]) throw notFound('Post');
  return rows[0];
}

async function lockPost(tx: PoolClient, userId: string, id: string) {
  const { rows } = await tx.query('SELECT * FROM posts WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
  if (!rows[0]) throw notFound('Post');
  return rows[0];
}

/** Content can't change once it's queued/scheduled/published — cancel the schedule first. */
function assertEditable(post: { publish_status: string | null }) {
  if (post.publish_status) {
    throw conflict('POST_LOCKED', `Content is locked while the post is ${post.publish_status}. Cancel the schedule to edit.`);
  }
}

/** Saves a new content version; any approval is invalidated because the approved text no longer exists. */
async function saveVersion(
  tx: PoolClient,
  post: { id: string; version: number; approval_status: string },
  userId: string,
  draft: ContentDraft,
  source: 'ai_regenerated' | 'manual_edit',
  report: ValidationReport,
  aiMeta: object,
) {
  const version = post.version + 1;
  const validation = { ...report, version };
  await tx.query(
    `UPDATE posts SET caption=$2, hashtags=$3, cta=$4, image_idea=$5, version=$6, validation=$7, ai_meta=$8,
            approval_status='draft', approved_version=NULL, approved_at=NULL, approved_by=NULL,
            rejection_reason=NULL, updated_at=now()
     WHERE id=$1`,
    [post.id, draft.caption, draft.hashtags, draft.cta, draft.imageIdea ?? '', version, validation, aiMeta],
  );
  await tx.query(
    `INSERT INTO post_versions (post_id, version, caption, hashtags, cta, image_idea, source, validation, ai_meta, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [post.id, version, draft.caption, draft.hashtags, draft.cta, draft.imageIdea ?? '', source, validation, aiMeta, userId],
  );
  await addPostEvent(tx, {
    postId: post.id,
    version,
    actorId: userId,
    action: source === 'manual_edit' ? 'edited' : 'regenerated',
    comment: post.approval_status === 'approved' ? 'Content changed — previous approval was revoked' : null,
  });
}

function aiFailure(err: unknown): never {
  if (err instanceof LlmError) {
    throw new AppError(502, 'AI_PROVIDER_ERROR', 'The AI provider failed to respond. Please try again.', err.message);
  }
  throw err;
}

const aiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? '0.0.0.0'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many AI requests — wait a minute and try again.' } },
});

export const postsRouter = Router();
postsRouter.param('id', (_req, _res, next, id: string) => {
  next(z.string().uuid().safeParse(id).success ? undefined : notFound('Post'));
});

postsRouter.post('/generate', aiLimiter, async (req, res) => {
  const user = currentUser(req);
  const input = GenerateSchema.parse(req.body);
  const business = await getBusiness(user.id, input.businessId);
  const result = await runContentPipeline(
    getContentModel(),
    { ...input, platforms: input.platforms as Platform[], business },
    env.AI_MAX_REVISIONS,
  ).catch(aiFailure);

  const postId = await withTransaction(async (tx) => {
    const validation = { ...result.report, version: 1 };
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO posts (user_id, business_id, topic, audience, tone, platforms, extra_instructions,
                          caption, hashtags, cta, image_idea, validation, ai_meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [user.id, business.id, input.topic, input.audience, input.tone, input.platforms, input.extraInstructions ?? null,
       result.draft.caption, result.draft.hashtags, result.draft.cta, result.draft.imageIdea ?? '', validation, result.meta],
    );
    const id = rows[0].id;
    await tx.query(
      `INSERT INTO post_versions (post_id, version, caption, hashtags, cta, image_idea, source, validation, ai_meta, created_by)
       VALUES ($1, 1, $2, $3, $4, $5, 'ai_generated', $6, $7, $8)`,
      [id, result.draft.caption, result.draft.hashtags, result.draft.cta, result.draft.imageIdea ?? '', validation, result.meta, user.id],
    );
    await addPostEvent(tx, { postId: id, version: 1, actorId: user.id, action: 'generated', meta: { model: result.meta.model } });
    return id;
  });
  res.status(201).json({ post: await loadPost(user.id, postId) });
});

postsRouter.get('/', async (req, res) => {
  const user = currentUser(req);
  const f = ListSchema.parse(req.query);
  const params: unknown[] = [user.id];
  let where = 'p.user_id = $1';
  if (['draft', 'approved', 'rejected'].includes(f.status)) {
    params.push(f.status);
    where += ` AND p.approval_status = $${params.length} AND p.publish_status IS NULL`;
  } else if (f.status !== 'all') {
    params.push(f.status);
    where += ` AND p.publish_status = $${params.length}`;
  }
  if (f.q) {
    params.push(`%${f.q}%`);
    where += ` AND (p.topic ILIKE $${params.length} OR p.caption ILIKE $${params.length} OR b.name ILIKE $${params.length})`;
  }
  const total = await pool.query(`SELECT count(*)::int AS n FROM posts p JOIN businesses b ON b.id=p.business_id WHERE ${where}`, params);
  params.push(f.limit, f.offset);
  const { rows } = await pool.query(
    `SELECT ${POST_COLS} FROM posts p JOIN businesses b ON b.id = p.business_id
     WHERE ${where} ORDER BY p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  res.json({ posts: rows, total: total.rows[0].n });
});

postsRouter.get('/:id', async (req, res) => {
  const user = currentUser(req);
  const post = await loadPost(user.id, req.params.id);
  const [versions, events, jobs] = await Promise.all([
    pool.query(
      `SELECT version, caption, hashtags, cta, image_idea AS "imageIdea", source, validation, ai_meta AS "aiMeta",
              created_at AS "createdAt" FROM post_versions WHERE post_id = $1 ORDER BY version DESC`,
      [post.id],
    ),
    pool.query(
      `SELECT e.id, e.version, e.action, e.comment, e.meta, e.created_at AS "createdAt", u.name AS "actorName"
       FROM post_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.post_id = $1 ORDER BY e.created_at DESC`,
      [post.id],
    ),
    listJobsForPost(post.id),
  ]);
  res.json({ post, versions: versions.rows, events: events.rows, jobs });
});

postsRouter.put('/:id/content', async (req, res) => {
  const user = currentUser(req);
  const body = EditSchema.parse(req.body);
  const draft = DraftSchema.parse(body);
  const current = await loadPost(user.id, req.params.id);
  const business = await getBusiness(user.id, current.businessId);
  // AI fact-check runs outside the transaction (slow network call), the write is version-checked inside it.
  const { report } = await validateContent(draft, business, current.platforms, getContentModel());
  await withTransaction(async (tx) => {
    const post = await lockPost(tx, user.id, req.params.id);
    assertEditable(post);
    if (body.expectedVersion && body.expectedVersion !== post.version) {
      throw conflict('VERSION_CONFLICT', 'This post was changed elsewhere — reload to see the latest version');
    }
    await saveVersion(tx, post, user.id, draft, 'manual_edit', report, { ...post.ai_meta, editedManually: true });
  });
  res.json({ post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/regenerate', aiLimiter, async (req, res) => {
  const user = currentUser(req);
  const { feedback } = RegenerateSchema.parse(req.body ?? {});
  const current = await loadPost(user.id, req.params.id);
  if (current.publishStatus) assertEditable({ publish_status: current.publishStatus });
  const business = await getBusiness(user.id, current.businessId);
  const result = await runContentPipeline(
    getContentModel(),
    {
      business,
      topic: current.topic,
      audience: current.audience,
      tone: current.tone,
      platforms: current.platforms,
      extraInstructions: current.extraInstructions,
      previous: { caption: current.caption, hashtags: current.hashtags, cta: current.cta, imageIdea: current.imageIdea ?? '' },
      feedback,
    },
    env.AI_MAX_REVISIONS,
  ).catch(aiFailure);
  await withTransaction(async (tx) => {
    const post = await lockPost(tx, user.id, req.params.id);
    assertEditable(post);
    await saveVersion(tx, post, user.id, result.draft, 'ai_regenerated', result.report, { ...result.meta, feedback: feedback ?? null });
  });
  res.json({ post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/validate', aiLimiter, async (req, res) => {
  const user = currentUser(req);
  const current = await loadPost(user.id, req.params.id);
  const business = await getBusiness(user.id, current.businessId);
  const { report } = await validateContent(
    { caption: current.caption, hashtags: current.hashtags, cta: current.cta, imageIdea: current.imageIdea ?? '' },
    business,
    current.platforms,
    getContentModel(),
  );
  const validation = { ...report, version: current.version };
  await pool.query('UPDATE posts SET validation=$2, updated_at=now() WHERE id=$1 AND version=$3', [current.id, validation, current.version]);
  await pool.query('UPDATE post_versions SET validation=$3 WHERE post_id=$1 AND version=$2', [current.id, current.version, validation]);
  res.json({ post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/approve', async (req, res) => {
  const user = currentUser(req);
  const { comment, expectedVersion } = ApproveSchema.parse(req.body ?? {});
  await withTransaction(async (tx) => {
    const post = await lockPost(tx, user.id, req.params.id);
    if (expectedVersion && expectedVersion !== post.version) {
      throw conflict('VERSION_CONFLICT', 'You are approving an outdated version — reload and review the latest content');
    }
    if (post.approval_status === 'approved' && post.approved_version === post.version) return; // idempotent
    assertEditable(post);
    // Approval gate: re-run deterministic rules against the CURRENT verified facts, plus any AI
    // fact-check errors recorded for this exact version.
    const biz = await tx.query('SELECT verified_facts FROM businesses WHERE id=$1', [post.business_id]);
    const ruleErrors = runClaimRules(
      { caption: post.caption, hashtags: post.hashtags, cta: post.cta, imageIdea: post.image_idea ?? '' },
      biz.rows[0].verified_facts,
      post.platforms,
    ).filter((i) => i.severity === 'error');
    const aiErrors =
      post.validation?.version === post.version
        ? (post.validation.issues ?? []).filter((i: { source: string; severity: string }) => i.source === 'ai' && i.severity === 'error')
        : [];
    const blocking = [...ruleErrors, ...aiErrors];
    if (blocking.length) {
      throw new AppError(422, 'VALIDATION_BLOCKED', 'Fix the unsupported claims before approving', blocking);
    }
    await tx.query(
      `UPDATE posts SET approval_status='approved', approved_version=version, approved_at=now(), approved_by=$2,
              rejection_reason=NULL, updated_at=now() WHERE id=$1`,
      [post.id, user.id],
    );
    await addPostEvent(tx, { postId: post.id, version: post.version, actorId: user.id, action: 'approved', comment: comment ?? null });
  });
  res.json({ post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/reject', async (req, res) => {
  const user = currentUser(req);
  const { reason } = RejectSchema.parse(req.body ?? {});
  await withTransaction(async (tx) => {
    const post = await lockPost(tx, user.id, req.params.id);
    assertEditable(post);
    await tx.query(
      `UPDATE posts SET approval_status='rejected', rejection_reason=$2, approved_version=NULL, approved_at=NULL,
              approved_by=NULL, updated_at=now() WHERE id=$1`,
      [post.id, reason],
    );
    await addPostEvent(tx, { postId: post.id, version: post.version, actorId: user.id, action: 'rejected', comment: reason });
  });
  res.json({ post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/publish', idempotent(), async (req, res) => {
  const user = currentUser(req);
  const input = PublishSchema.parse(req.body);
  const result = await requestPublish(user.id, req.params.id, input);
  res.status(result.created > 0 ? 201 : 200).json({ ...result, post: await loadPost(user.id, req.params.id) });
});

postsRouter.post('/:id/cancel-schedule', async (req, res) => {
  const user = currentUser(req);
  const result = await cancelSchedule(user.id, req.params.id);
  res.json({ ...result, post: await loadPost(user.id, req.params.id) });
});

postsRouter.delete('/:id', async (req, res) => {
  const user = currentUser(req);
  await withTransaction(async (tx) => {
    const post = await lockPost(tx, user.id, req.params.id);
    const jobs = await tx.query(`SELECT 1 FROM publish_jobs WHERE post_id=$1 AND status <> 'cancelled' LIMIT 1`, [post.id]);
    if (jobs.rowCount) throw conflict('POST_LOCKED', 'Posts with publishing history cannot be deleted');
    await tx.query('DELETE FROM posts WHERE id=$1', [post.id]);
  });
  res.status(204).end();
});
