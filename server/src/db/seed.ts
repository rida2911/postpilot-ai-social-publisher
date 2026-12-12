import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { pool } from './pool.js';
import { migrate } from './migrate.js';
import { logger } from '../lib/logger.js';

/** Idempotent: creates the demo user and a sample business profile if they don't exist. */
export async function seedDemo() {
  const hash = await bcrypt.hash(env.DEMO_PASSWORD, 10);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [env.DEMO_EMAIL.toLowerCase(), 'Demo Marketer', hash],
  );
  const userId = rows[0].id;
  const existing = await pool.query('SELECT 1 FROM businesses WHERE user_id = $1 LIMIT 1', [userId]);
  if (existing.rowCount === 0) {
    await pool.query(
      `INSERT INTO businesses (user_id, name, industry, description, website, verified_facts)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        'Brew & Bloom Café',
        'Food & Beverage',
        'Neighbourhood specialty coffee shop and bakery in Indiranagar, Bengaluru.',
        'https://example.com/brew-and-bloom',
        [
          'Open daily 7 AM to 10 PM',
          'Located in Indiranagar, Bengaluru',
          'Coffee beans sourced from Chikmagalur estates',
          'Freshly baked croissants every morning',
          'Free Wi-Fi for customers',
          'Weekend offer: 20% off on all cold brews (Saturday and Sunday)',
        ],
      ],
    );
  }
  logger.info({ email: env.DEMO_EMAIL }, 'Demo data ready');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate()
    .then(seedDemo)
    .then(() => pool.end())
    .catch((err) => {
      logger.error({ err }, 'Seed failed');
      process.exit(1);
    });
}
