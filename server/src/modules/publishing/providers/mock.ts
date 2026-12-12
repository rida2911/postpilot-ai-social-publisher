import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { PublishError, type PublishProvider, type PublishRequest, type PublishResult } from './types.js';

export interface MockOptions {
  failureRate: number; // 0..1
  latencyMs: number;
  random?: () => number; // injectable for tests
}

/**
 * ⚠️ MOCK publishing provider — no real Facebook/Instagram API is called.
 * It "publishes" into the mock_social_posts table and simulates real-world failure modes:
 *   - transient failure BEFORE the post is created (e.g. HTTP 503)
 *   - failure AFTER the post was created but the response was lost (timeout) — the nasty case
 *     that causes duplicate posts without idempotency. A retry with the same idempotency key
 *     returns the already-created post instead of creating a second one.
 * Put "[simulate-fail]" in a caption to force every attempt to fail (to demo final failure).
 */
export class MockSocialProvider implements PublishProvider {
  readonly name = 'mock';
  constructor(
    private db: Pool,
    private opts: MockOptions,
  ) {}

  async publish(req: PublishRequest): Promise<PublishResult> {
    const rnd = this.opts.random ?? Math.random;
    await new Promise((r) => setTimeout(r, this.opts.latencyMs * (0.5 + rnd())));

    if (req.message.includes('[simulate-fail]')) {
      throw new PublishError('MOCK: simulated permanent outage ([simulate-fail] in caption)', true);
    }

    const roll = rnd();
    if (roll < this.opts.failureRate / 2) {
      throw new PublishError(`MOCK: ${req.platform} API returned 503 Service Unavailable`, true);
    }

    const externalId = `mock_${req.platform.slice(0, 2)}_${randomBytes(6).toString('hex')}`;
    const inserted = await this.db.query<{ external_id: string }>(
      `INSERT INTO mock_social_posts (platform, idempotency_key, external_id, payload)
       VALUES ($1, $2, $3, $4) ON CONFLICT (idempotency_key) DO NOTHING RETURNING external_id`,
      [req.platform, req.idempotencyKey, externalId, { message: req.message, imageUrl: req.imageUrl ?? null }],
    );

    if (roll < this.opts.failureRate) {
      throw new PublishError(`MOCK: ${req.platform} request timed out after the post was created`, true);
    }

    if (inserted.rows[0]) {
      return { externalId: inserted.rows[0].external_id, url: mockUrl(req.platform, inserted.rows[0].external_id) };
    }
    // Same idempotency key seen before → return the existing post, never create a duplicate.
    const { rows } = await this.db.query<{ external_id: string }>(
      'SELECT external_id FROM mock_social_posts WHERE idempotency_key = $1',
      [req.idempotencyKey],
    );
    return { externalId: rows[0].external_id, url: mockUrl(req.platform, rows[0].external_id), deduplicated: true };
  }
}

const mockUrl = (platform: string, id: string) => `/mock-feed#${platform}-${id}`;
