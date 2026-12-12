import { env } from '../../../config/env.js';
import { pool } from '../../../db/pool.js';
import { MetaGraphProvider } from './meta.js';
import { MockSocialProvider } from './mock.js';
import type { PublishProvider } from './types.js';

let provider: PublishProvider | null = null;

export function getPublishProvider(): PublishProvider {
  if (!provider) {
    provider =
      env.PUBLISH_PROVIDER === 'meta'
        ? new MetaGraphProvider({
            pageId: env.META_PAGE_ID,
            pageAccessToken: env.META_PAGE_ACCESS_TOKEN,
            igUserId: env.META_IG_USER_ID,
            graphVersion: env.META_GRAPH_VERSION,
          })
        : new MockSocialProvider(pool, { failureRate: env.MOCK_FAILURE_RATE, latencyMs: env.MOCK_LATENCY_MS });
  }
  return provider;
}

export * from './types.js';
