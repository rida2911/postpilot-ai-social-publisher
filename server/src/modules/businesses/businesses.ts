import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { currentUser } from '../../auth/auth.js';
import { notFound } from '../../lib/errors.js';
import type { BusinessContext } from '../../ai/types.js';

export const BusinessSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industry: z.string().trim().max(80).default(''),
  description: z.string().trim().max(1000).default(''),
  website: z
    .string()
    .trim()
    .url()
    .max(300)
    .nullish()
    .or(z.literal('').transform(() => null)),
  verifiedFacts: z
    .array(z.string().trim().min(1).max(300))
    .max(50)
    .default([])
    .transform((f) => [...new Set(f)]),
});

const COLS = `id, name, industry, description, website, verified_facts AS "verifiedFacts",
              created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function getBusiness(userId: string, id: string) {
  const { rows } = await pool.query(`SELECT ${COLS} FROM businesses WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw notFound('Business');
  return rows[0] as BusinessContext & { id: string };
}

export const businessesRouter = Router();
businessesRouter.param('id', (_req, _res, next, id: string) => {
  next(z.string().uuid().safeParse(id).success ? undefined : notFound('Business'));
});

businessesRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLS} FROM businesses WHERE user_id = $1 ORDER BY created_at`, [
    currentUser(req).id,
  ]);
  res.json({ businesses: rows });
});

businessesRouter.post('/', async (req, res) => {
  const b = BusinessSchema.parse(req.body);
  const { rows } = await pool.query(
    `INSERT INTO businesses (user_id, name, industry, description, website, verified_facts)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLS}`,
    [currentUser(req).id, b.name, b.industry, b.description, b.website ?? null, b.verifiedFacts],
  );
  res.status(201).json({ business: rows[0] });
});

businessesRouter.put('/:id', async (req, res) => {
  const b = BusinessSchema.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE businesses SET name=$3, industry=$4, description=$5, website=$6, verified_facts=$7, updated_at=now()
     WHERE id=$1 AND user_id=$2 RETURNING ${COLS}`,
    [req.params.id, currentUser(req).id, b.name, b.industry, b.description, b.website ?? null, b.verifiedFacts],
  );
  if (!rows[0]) throw notFound('Business');
  res.json({ business: rows[0] });
});
