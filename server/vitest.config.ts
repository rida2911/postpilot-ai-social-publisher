import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false, // integration tests share one database
    testTimeout: 20000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/socialpilot_test',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1',
      JWT_SECRET: 'test-secret-at-least-16-chars',
      AI_PROVIDER: 'mock',
      PUBLISH_PROVIDER: 'mock',
      MOCK_FAILURE_RATE: '0',
      MOCK_LATENCY_MS: '0',
      PUBLISH_BACKOFF_MS: '100',
      RUN_WORKER_IN_API: 'false',
      SERVE_WEB: 'false',
    },
  },
});
