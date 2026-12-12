import request from 'supertest';
import type { Express } from 'express';
import { pool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seedDemo } from '../src/db/seed.js';
import { getPublishQueue } from '../src/modules/publishing/queue.js';

export async function resetDb() {
  await migrate();
  await pool.query(
    'TRUNCATE mock_social_posts, idempotency_keys, job_attempts, publish_jobs, post_events, post_versions, posts, businesses, users CASCADE',
  );
  await getPublishQueue().obliterate({ force: true });
  await seedDemo();
}

export async function loginDemo(app: Express) {
  const res = await request(app).post('/api/auth/login').send({ email: 'demo@postpilot.app', password: 'Demo@1234' });
  return res.body.token as string;
}

/** Inserts an approved post directly (fast path for worker tests). */
export async function createApprovedPost(caption = 'Fresh coffee from 7 AM', platforms = ['facebook']) {
  const { rows: u } = await pool.query(`SELECT id FROM users WHERE email='demo@postpilot.app'`);
  const { rows: b } = await pool.query('SELECT id FROM businesses WHERE user_id=$1', [u[0].id]);
  const { rows } = await pool.query(
    `INSERT INTO posts (user_id, business_id, topic, audience, tone, platforms, caption, hashtags, cta,
                        approval_status, approved_version, approved_at)
     VALUES ($1,$2,'t','a','friendly',$3,$4,'{coffee}','Visit','approved',1,now()) RETURNING id`,
    [u[0].id, b[0].id, platforms, caption],
  );
  return { postId: rows[0].id as string, userId: u[0].id as string };
}

export async function insertJob(postId: string, platform = 'facebook', maxAttempts = 3) {
  const { rows } = await pool.query(
    `INSERT INTO publish_jobs (post_id, platform, post_version, idempotency_key, status, provider, max_attempts)
     VALUES ($1,$2,1,$3,'queued','mock',$4) RETURNING id`,
    [postId, platform, `pub:${postId}:${platform}:v1:g0`, maxAttempts],
  );
  return rows[0].id as string;
}
