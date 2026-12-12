import { env } from './config/env.js';
import { createApp } from './app.js';
import { migrate } from './db/migrate.js';
import { seedDemo } from './db/seed.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { startPublishWorker } from './modules/publishing/worker.js';
import { getPublishQueue } from './modules/publishing/queue.js';

async function main() {
  if (env.AUTO_MIGRATE) await migrate();
  if (env.SEED_DEMO) await seedDemo();

  const app = createApp();
  const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API listening'));

  // In production you can run the worker separately (`npm run start:worker`) and set RUN_WORKER_IN_API=false.
  const worker = env.RUN_WORKER_IN_API ? startPublishWorker() : null;

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully');
    server.close();
    await worker?.close(); // lets in-flight jobs finish
    await getPublishQueue().close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
