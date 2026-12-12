import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db/pool.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

/**
 * Stripe-style Idempotency-Key support. The first response for (user, key) is stored; a retry of the same
 * request (double-click, flaky network) gets the stored response replayed instead of running again.
 * Re-using a key with a different body is rejected.
 */
export function idempotent() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = req.header('Idempotency-Key');
    if (!key || !req.user) return next();
    if (key.length > 200) return next(new AppError(400, 'BAD_IDEMPOTENCY_KEY', 'Idempotency-Key is too long'));

    const hash = createHash('sha256')
      .update(`${req.method} ${req.originalUrl} ${JSON.stringify(req.body ?? {})}`)
      .digest('hex');
    const { rows } = await pool.query(
      'SELECT request_hash, status_code, response FROM idempotency_keys WHERE user_id = $1 AND key = $2',
      [req.user.id, key],
    );
    if (rows[0]) {
      if (rows[0].request_hash !== hash) {
        return next(new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different request'));
      }
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(rows[0].status_code).json(rows[0].response);
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode < 500) {
        pool
          .query(
            `INSERT INTO idempotency_keys (user_id, key, request_hash, status_code, response)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [req.user!.id, key, hash, res.statusCode, JSON.stringify(body)],
          )
          .catch((err) => logger.error({ err }, 'Failed to store idempotency key'));
      }
      return originalJson(body);
    };
    next();
  };
}
