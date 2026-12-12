import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { startPublishWorker, reconcile } from '../src/modules/publishing/worker.js';
import { getPublishQueue } from '../src/modules/publishing/queue.js';
import { loginDemo, resetDb } from './helpers.js';

/** Full path through a real BullMQ worker + Redis + Postgres, with the mock provider. */
const app = createApp();
let worker: ReturnType<typeof startPublishWorker>;
let token = '';
const auth = () => ({ authorization: `Bearer ${token}` });

const waitFor = async (fn: () => Promise<boolean>, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('timed out waiting');
};

async function approvedPost(caption: string) {
  const b = await request(app).get('/api/businesses').set(auth());
  const gen = await request(app)
    .post('/api/posts/generate')
    .set(auth())
    .send({ businessId: b.body.businesses[0].id, topic: 'Croissants', audience: 'locals', tone: 'friendly', platforms: ['facebook', 'instagram'] });
  const id = gen.body.post.id;
  await request(app).put(`/api/posts/${id}/content`).set(auth()).send({ caption, hashtags: ['bakery'], cta: 'Visit' });
  await request(app).post(`/api/posts/${id}/approve`).set(auth()).send({});
  return id as string;
}

beforeAll(async () => {
  await resetDb();
  worker = startPublishWorker();
});
beforeEach(async () => {
  await resetDb();
  token = await loginDemo(app);
});
afterAll(async () => {
  await worker.close();
  await getPublishQueue().close();
  await pool.end();
});

describe('BullMQ worker end-to-end', () => {
  it('publishes to every platform exactly once', async () => {
    const id = await approvedPost('Freshly baked croissants every morning');
    await request(app).post(`/api/posts/${id}/publish`).set(auth()).send({ mode: 'now' });
    await waitFor(async () => (await request(app).get(`/api/posts/${id}`).set(auth())).body.post.publishStatus === 'published');
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM mock_social_posts m JOIN publish_jobs j ON j.idempotency_key = m.idempotency_key WHERE j.post_id=$1`,
      [id],
    );
    expect(rows[0].n).toBe(2);
  });

  it('retries automatically with backoff and ends in Failed after max attempts', async () => {
    const id = await approvedPost('Croissants every morning [simulate-fail]');
    await request(app).post(`/api/posts/${id}/publish`).set(auth()).send({ mode: 'now' });
    await waitFor(async () => (await request(app).get(`/api/posts/${id}`).set(auth())).body.post.publishStatus === 'failed', 15000);
    const detail = await request(app).get(`/api/posts/${id}`).set(auth());
    for (const j of detail.body.jobs) {
      expect(j.status).toBe('failed');
      expect(j.attempts).toBe(j.maxAttempts);
    }
    const job = await request(app).get(`/api/jobs/${detail.body.jobs[0].id}`).set(auth());
    expect(job.body.job.attemptLog).toHaveLength(detail.body.jobs[0].maxAttempts);
    expect(detail.body.events.some((e: { action: string }) => e.action === 'failed')).toBe(true);
  });

  it('reconciler re-enqueues jobs that are queued in Postgres but missing from Redis', async () => {
    const id = await approvedPost('Freshly baked croissants every morning');
    await worker.worker.pause();
    await request(app).post(`/api/posts/${id}/publish`).set(auth()).send({ mode: 'now' });
    // simulate Redis data loss
    await getPublishQueue().obliterate({ force: true });
    await pool.query(`UPDATE publish_jobs SET updated_at = now() - interval '1 minute' WHERE post_id=$1`, [id]);
    expect(await reconcile()).toBe(2);
    worker.worker.resume();
    await waitFor(async () => (await request(app).get(`/api/posts/${id}`).set(auth())).body.post.publishStatus === 'published');
  });
});
