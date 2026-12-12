import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { AppError, errorHandler } from './lib/errors.js';
import { authRouter, requireAuth } from './auth/auth.js';
import { businessesRouter } from './modules/businesses/businesses.js';
import { postsRouter } from './modules/posts/posts.js';
import { dashboardRouter, jobsRouter, mockFeedRouter } from './modules/dashboard/dashboard.js';
import { getPublishQueue } from './modules/publishing/queue.js';
import { getPublishProvider } from './modules/publishing/providers/index.js';
import { getContentModel } from './ai/models.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',') }));
  app.use(express.json({ limit: '200kb' }));
  if (env.NODE_ENV !== 'test') app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => !req.url?.startsWith('/api') } }));

  app.get('/api/health', async (_req, res) => {
    const checks: Record<string, string> = {};
    try {
      await pool.query('SELECT 1');
      checks.database = 'ok';
    } catch {
      checks.database = 'down';
    }
    try {
      await getPublishQueue().getJobCounts('waiting');
      checks.redis = 'ok';
    } catch {
      checks.redis = 'down';
    }
    const ok = Object.values(checks).every((v) => v === 'ok');
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks });
  });

  app.get('/api/config', (_req, res) => {
    const ai = getContentModel().info;
    res.json({
      ai,
      publishProvider: getPublishProvider().name,
      mockFailureRate: getPublishProvider().name === 'mock' ? env.MOCK_FAILURE_RATE : null,
      maxAttempts: env.PUBLISH_MAX_ATTEMPTS,
      maxRevisions: env.AI_MAX_REVISIONS,
      demo: { email: env.SEED_DEMO ? env.DEMO_EMAIL : null },
      queueDashboard: !!env.BULL_BOARD_PASSWORD,
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/businesses', requireAuth, businessesRouter);
  app.use('/api/posts', requireAuth, postsRouter);
  app.use('/api/dashboard', requireAuth, dashboardRouter);
  app.use('/api/jobs', requireAuth, jobsRouter);
  app.use('/api/mock-feed', requireAuth, mockFeedRouter);
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));

  // Bull Board (queue inspector) — only when a password is configured.
  if (env.BULL_BOARD_PASSWORD) {
    const serverAdapter = new ExpressAdapter();
    serverAdapter.setBasePath('/admin/queues');
    createBullBoard({ queues: [new BullMQAdapter(getPublishQueue())], serverAdapter });
    app.use('/admin/queues', basicAuth(env.BULL_BOARD_USER, env.BULL_BOARD_PASSWORD), serverAdapter.getRouter());
  }

  // Serve the built React app (single-service deployment).
  const webDir = path.resolve(process.cwd(), 'public');
  if (env.SERVE_WEB && existsSync(path.join(webDir, 'index.html'))) {
    app.use(express.static(webDir, { maxAge: '1h', index: false }));
    app.get(/^\/(?!api|admin).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}

function basicAuth(user: string, password: string) {
  const expected = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization === expected) return next();
    res.setHeader('WWW-Authenticate', 'Basic realm="queues"');
    res.status(401).send('Authentication required');
  };
}
