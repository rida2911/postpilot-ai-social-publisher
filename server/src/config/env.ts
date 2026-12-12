import 'dotenv/config';
import { z } from 'zod';

/**
 * All configuration comes from environment variables and is validated once at boot.
 * A bad/missing value fails fast with a readable message instead of a runtime surprise.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: bool.default(false),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('*'),

  // AI provider: gemini | openai (any OpenAI-compatible API: OpenAI, Groq, OpenRouter) | mock
  AI_PROVIDER: z.enum(['auto', 'gemini', 'openai', 'mock']).default('auto'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-flash-latest'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  AI_MAX_REVISIONS: z.coerce.number().int().min(0).max(5).default(2),

  // Publishing
  PUBLISH_PROVIDER: z.enum(['mock', 'meta']).default('mock'),
  MOCK_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.25),
  MOCK_LATENCY_MS: z.coerce.number().int().min(0).default(1200),
  META_PAGE_ID: z.string().optional(),
  META_PAGE_ACCESS_TOKEN: z.string().optional(),
  META_IG_USER_ID: z.string().optional(),
  META_GRAPH_VERSION: z.string().default('v21.0'),
  PUBLISH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  PUBLISH_BACKOFF_MS: z.coerce.number().int().min(100).default(3000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(5),

  // Run the BullMQ worker inside the API process (handy for single-service free hosting)
  RUN_WORKER_IN_API: bool.default(true),
  SERVE_WEB: bool.default(true),
  AUTO_MIGRATE: bool.default(true),
  SEED_DEMO: bool.default(true),
  DEMO_EMAIL: z.string().email().default('demo@postpilot.app'),
  DEMO_PASSWORD: z.string().min(6).default('Demo@1234'),

  // Optional basic-auth for the Bull Board queue UI at /admin/queues
  BULL_BOARD_USER: z.string().default('admin'),
  BULL_BOARD_PASSWORD: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
