import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requirePermission, requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, idParam, page, setTotal } from '../http';

export const promotions = Router();

promotions.get('/', requireRole('agent', 'management'), async (req, res) => {
  const pg = page(req, 100);
  setTotal(res, Number((await one(pool, 'SELECT COUNT(*) AS n FROM promotions'))!.n)).json(
    await rows(
      pool,
      `SELECT p.id, b.name AS beerName, p.promo_price AS price, p.starts_at AS startsAt, p.ends_at AS endsAt,
        CASE WHEN p.cancelled_at IS NOT NULL AND p.cancelled_at <= UTC_TIMESTAMP() THEN 'cancelled'
             WHEN p.ends_at <= UTC_TIMESTAMP() THEN 'ended'
             WHEN p.starts_at > UTC_TIMESTAMP() THEN 'scheduled' ELSE 'active' END AS status
       FROM promotions p JOIN beer_types b ON b.id = p.beer_type_id ORDER BY p.starts_at DESC${pg.sql}`,
    ),
  );
});

promotions.post('/', requirePermission('promotion.manage'), async (req, res) => {
  const b = z.object({ beerTypeId: z.number().int(), price: z.number().positive(), startsAt: z.string().datetime(), endsAt: z.string().datetime() }).parse(req.body);
  const [from, to] = [new Date(b.startsAt), new Date(b.endsAt)];
  if (to <= from) throw new HttpError(400, 'The promotion must end after it starts');
  if (!(await one(pool, 'SELECT id FROM beer_types WHERE id = ? AND active = 1', [b.beerTypeId]))) throw new HttpError(404, 'Active beer type not found');
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO promotions (beer_type_id, promo_price, starts_at, ends_at, created_by) VALUES (?,?,?,?,?)', [b.beerTypeId, b.price, from, to, req.user!.id]);
    await audit(c, req.user!.id, 'promotion.create', 'promotion', r.insertId, b);
    return r.insertId;
  });
  res.status(201).json({ id });
});

// Cancelling stops the promotion for new sales; sales already made keep the price they were sold at.
promotions.post('/:id/cancel', requirePermission('promotion.manage'), async (req, res) => {
  await tx(async (c) => {
    const r = await exec(c, 'UPDATE promotions SET cancelled_at = UTC_TIMESTAMP() WHERE id = ? AND cancelled_at IS NULL AND ends_at > UTC_TIMESTAMP()', [idParam(req)]);
    if (!r.affectedRows) throw new HttpError(409, 'Promotion not found, already ended, or already cancelled');
    await audit(c, req.user!.id, 'promotion.cancel', 'promotion', idParam(req));
  });
  res.json({ ok: true });
});
