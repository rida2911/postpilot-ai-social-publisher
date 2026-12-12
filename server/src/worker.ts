/** Standalone worker process (docker-compose `worker` service). Scale horizontally by running more copies. */
import { env } from './config/env.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { startPublishWorker } from './modules/publishing/worker.js';
import { getPublishQueue } from './modules/publishing/queue.js';

async function main() {
  if (env.AUTO_MIGRATE) await migrate();
  const worker = startPublishWorker();
  const shutdown = async () => {
    await worker.close();
    await getPublishQueue().close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
