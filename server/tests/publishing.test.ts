import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnrecoverableError } from 'bullmq';
import { pool } from '../src/db/pool.js';
import { processPublishJob } from '../src/modules/publishing/processor.js';
import { MockSocialProvider } from '../src/modules/publishing/providers/mock.js';
import { PublishError, type PublishProvider } from '../src/modules/publishing/providers/types.js';
import { getPublishQueue } from '../src/modules/publishing/queue.js';
import { createApprovedPost, insertJob, resetDb } from './helpers.js';

const okProvider = (): PublishProvider & { publish: ReturnType<typeof vi.fn> } => ({
  name: 'fake',
  publish: vi.fn(async () => ({ externalId: 'ext_1' })),
});
const job = async (id: string) => (await pool.query('SELECT * FROM publish_jobs WHERE id=$1', [id])).rows[0];
const post = async (id: string) => (await pool.query('SELECT * FROM posts WHERE id=$1', [id])).rows[0];

afterAll(async () => {
  await getPublishQueue().close();
  await pool.end();
});

describe('publish job processor', () => {
  beforeEach(resetDb);

  it('publishes an approved post and records the attempt', async () => {
    const { postId } = await createApprovedPost();
    const jobId = await insertJob(postId);
    const provider = okProvider();
    const out = await processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 3 });
    expect(out).toMatchObject({ outcome: 'published', externalId: 'ext_1' });
    expect(provider.publish).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: `pub:${postId}:facebook:v1:g0` }));
    expect((await job(jobId)).status).toBe('published');
    expect((await post(postId)).publish_status).toBe('published');
  });

  it('is idempotent: re-running a published job never calls the provider again', async () => {
    const { postId } = await createApprovedPost();
    const jobId = await insertJob(postId);
    const provider = okProvider();
    await processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 3 });
    const again = await processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 3 });
    expect(again).toEqual({ outcome: 'skipped', reason: 'already published' });
    expect(provider.publish).toHaveBeenCalledTimes(1);
  });

  it('refuses to publish if the post is no longer approved (defence in depth)', async () => {
    const { postId } = await createApprovedPost();
    const jobId = await insertJob(postId);
    await pool.query(`UPDATE posts SET approval_status='draft', approved_version=NULL, version=2 WHERE id=$1`, [postId]);
    const provider = okProvider();
    await expect(processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 3 })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(provider.publish).not.toHaveBeenCalled();
    expect((await job(jobId)).status).toBe('failed');
  });

  it('requeues on a retryable error, then marks failed on the last attempt', async () => {
    const { postId } = await createApprovedPost();
    const jobId = await insertJob(postId, 'facebook', 2);
    const provider: PublishProvider = { name: 'fake', publish: vi.fn(async () => { throw new PublishError('503', true); }) };

    await expect(processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 2 })).rejects.toThrow('503');
    let j = await job(jobId);
    expect(j.status).toBe('queued');
    expect(j.next_retry_at).not.toBeNull();

    await expect(processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 1, maxAttempts: 2 })).rejects.toThrow('503');
    j = await job(jobId);
    expect(j.status).toBe('failed');
    expect(j.attempts).toBe(2);
    const attempts = await pool.query('SELECT outcome FROM job_attempts WHERE job_id=$1 ORDER BY attempt_no', [jobId]);
    expect(attempts.rows.map((r) => r.outcome)).toEqual(['error', 'error']);
    expect((await post(postId)).publish_status).toBe('failed');
  });

  it('fails immediately on a non-retryable error', async () => {
    const { postId } = await createApprovedPost();
    const jobId = await insertJob(postId);
    const provider: PublishProvider = { name: 'fake', publish: vi.fn(async () => { throw new PublishError('bad token', false); }) };
    await expect(processPublishJob({ db: pool, provider }, jobId, { attemptsMade: 0, maxAttempts: 5 })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect((await job(jobId)).status).toBe('failed');
  });
});

describe('mock social provider', () => {
  beforeEach(resetDb);

  it('dedupes by idempotency key, even when the first response was lost after creation', async () => {
    // roll < failureRate/2 → fail before; < failureRate → fail AFTER creating; else success
    const rolls = [0.4, 0.4, 0.9, 0.9];
    const provider = new MockSocialProvider(pool, { failureRate: 0.5, latencyMs: 0, random: () => rolls.shift() ?? 0.9 });
    const req = { platform: 'facebook' as const, message: 'hi', idempotencyKey: 'k1' };

    await expect(provider.publish(req)).rejects.toThrow(/timed out after the post was created/);
    const retry = await provider.publish(req);
    expect(retry.deduplicated).toBe(true);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM mock_social_posts WHERE idempotency_key='k1'`);
    expect(rows[0].n).toBe(1);
  });
});
