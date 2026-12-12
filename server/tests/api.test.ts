import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { getPublishQueue } from '../src/modules/publishing/queue.js';
import { loginDemo, resetDb } from './helpers.js';

const app = createApp();
let token = '';
let businessId = '';
const auth = () => ({ authorization: `Bearer ${token}` });

async function generate() {
  const res = await request(app)
    .post('/api/posts/generate')
    .set(auth())
    .send({ businessId, topic: 'Weekend cold brew', audience: 'students', tone: 'playful', platforms: ['facebook', 'instagram'] });
  expect(res.status).toBe(201);
  return res.body.post;
}

beforeAll(async () => {
  await resetDb();
});
beforeEach(async () => {
  await resetDb();
  token = await loginDemo(app);
  const b = await request(app).get('/api/businesses').set(auth());
  businessId = b.body.businesses[0].id;
});
afterAll(async () => {
  await getPublishQueue().close();
  await pool.end();
});

describe('auth & validation', () => {
  it('rejects unauthenticated requests and bad credentials', async () => {
    expect((await request(app).get('/api/posts')).status).toBe(401);
    const bad = await request(app).post('/api/auth/login').send({ email: 'demo@postpilot.app', password: 'nope' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns structured 400s for invalid input', async () => {
    const res = await request(app).post('/api/posts/generate').set(auth()).send({ businessId, topic: 'x', platforms: ['tiktok'] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['topic', 'platforms.0']));
  });

  it('returns 404 for malformed ids instead of a DB error', async () => {
    expect((await request(app).get('/api/posts/not-a-uuid').set(auth())).status).toBe(404);
  });
});

describe('content → approval → publishing workflow', () => {
  it('generates a draft with version history and an audit event', async () => {
    const post = await generate();
    expect(post.approvalStatus).toBe('draft');
    expect(post.version).toBe(1);
    expect(post.aiMeta.isMock).toBe(true);
    const detail = await request(app).get(`/api/posts/${post.id}`).set(auth());
    expect(detail.body.versions).toHaveLength(1);
    expect(detail.body.events[0].action).toBe('generated');
  });

  it('blocks publishing until the post is explicitly approved', async () => {
    const post = await generate();
    const res = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'now' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_APPROVED');
  });

  it('blocks approval while unsupported claims exist, then allows it once fixed', async () => {
    const post = await generate();
    const edit = await request(app)
      .put(`/api/posts/${post.id}/content`)
      .set(auth())
      .send({ caption: 'Best coffee in Bengaluru, guaranteed! 50% off', hashtags: ['coffee'], cta: 'Come by' });
    expect(edit.body.post.version).toBe(2);
    expect(edit.body.post.validation.passed).toBe(false);

    const blocked = await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({});
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('VALIDATION_BLOCKED');

    await request(app).put(`/api/posts/${post.id}/content`).set(auth()).send({ caption: '20% off cold brews this weekend!', hashtags: ['coldbrew'], cta: 'See you' });
    const ok = await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({ comment: 'ship it' });
    expect(ok.status).toBe(200);
    expect(ok.body.post).toMatchObject({ approvalStatus: 'approved', approvedVersion: 3 });
  });

  it('revokes approval when approved content is edited', async () => {
    const post = await generate();
    await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({});
    const edit = await request(app).put(`/api/posts/${post.id}/content`).set(auth()).send({ caption: 'Changed copy', hashtags: [], cta: '' });
    expect(edit.body.post.approvalStatus).toBe('draft');
    const pub = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'now' });
    expect(pub.status).toBe(409);
  });

  it('rejects with a required reason and records it', async () => {
    const post = await generate();
    expect((await request(app).post(`/api/posts/${post.id}/reject`).set(auth()).send({ reason: '' })).status).toBe(400);
    const res = await request(app).post(`/api/posts/${post.id}/reject`).set(auth()).send({ reason: 'Off-brand' });
    expect(res.body.post).toMatchObject({ approvalStatus: 'rejected', rejectionReason: 'Off-brand' });
  });

  it('detects stale approvals with optimistic concurrency', async () => {
    const post = await generate();
    await request(app).put(`/api/posts/${post.id}/content`).set(auth()).send({ caption: 'v2', hashtags: [], cta: '' });
    const res = await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({ expectedVersion: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('creates exactly one job per platform no matter how often publish is called', async () => {
    const post = await generate();
    await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({});

    const first = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).set('Idempotency-Key', 'k-1').send({ mode: 'now' });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(2);

    // same key → stored response replayed
    const replay = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).set('Idempotency-Key', 'k-1').send({ mode: 'now' });
    expect(replay.headers['idempotent-replayed']).toBe('true');

    // no key / concurrent double-clicks → no new jobs
    const results = await Promise.all(
      [1, 2, 3].map(() => request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'now' })),
    );
    for (const r of results) expect(r.body.created ?? 0).toBe(0);

    const { rows } = await pool.query('SELECT count(*)::int AS n FROM publish_jobs WHERE post_id=$1', [post.id]);
    expect(rows[0].n).toBe(2);
    const queued = await getPublishQueue().getJobCounts('waiting');
    expect(queued.waiting).toBe(2);

    // reusing a key with a different body is an error
    const reuse = await request(app)
      .post(`/api/posts/${post.id}/publish`).set(auth()).set('Idempotency-Key', 'k-1')
      .send({ mode: 'schedule', scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
    expect(reuse.status).toBe(422);
  });

  it('locks content while queued', async () => {
    const post = await generate();
    await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({});
    await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'now' });
    const edit = await request(app).put(`/api/posts/${post.id}/content`).set(auth()).send({ caption: 'sneaky change', hashtags: [], cta: '' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('POST_LOCKED');
  });

  it('schedules as a delayed BullMQ job, and can cancel and reschedule', async () => {
    const post = await generate();
    await request(app).post(`/api/posts/${post.id}/approve`).set(auth()).send({});
    const at = new Date(Date.now() + 3600_000).toISOString();
    const res = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'schedule', scheduledAt: at });
    expect(res.body.post.publishStatus).toBe('scheduled');
    expect((await getPublishQueue().getJobCounts('delayed')).delayed).toBe(2);

    const tooSoon = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'schedule', scheduledAt: new Date().toISOString() });
    expect(tooSoon.status).toBe(400);

    const cancel = await request(app).post(`/api/posts/${post.id}/cancel-schedule`).set(auth()).send({});
    expect(cancel.body.cancelled).toBe(2);
    expect(cancel.body.post.publishStatus).toBeNull();
    expect((await getPublishQueue().getJobCounts('delayed')).delayed).toBe(0);

    const again = await request(app).post(`/api/posts/${post.id}/publish`).set(auth()).send({ mode: 'schedule', scheduledAt: at });
    expect(again.body.created).toBe(2); // new idempotency generation after cancel
  });

  it('serves dashboard stats', async () => {
    await generate();
    const res = await request(app).get('/api/dashboard/stats').set(auth());
    expect(res.status).toBe(200);
    expect(res.body.posts.total).toBe(1);
    expect(res.body.jobs).toEqual({ queued: 0, scheduled: 0, processing: 0, published: 0, failed: 0 });
    expect(res.body.last7Days).toHaveLength(7);
  });
});
