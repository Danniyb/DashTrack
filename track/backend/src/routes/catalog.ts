import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requirePermission, requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError } from '../http';
import { todayStr } from '../config';

export const catalog = Router();

const PROMO = (col: string) => `(SELECT pr.${col} FROM promotions pr WHERE pr.beer_type_id = b.id AND pr.starts_at <= UTC_TIMESTAMP()
  AND pr.ends_at > UTC_TIMESTAMP() AND pr.cancelled_at IS NULL ORDER BY pr.starts_at DESC, pr.id DESC LIMIT 1)`;

const CURRENT_PRICE = `(SELECT p.price_per_dozen FROM beer_prices p
  WHERE p.beer_type_id = b.id AND p.effective_from <= UTC_TIMESTAMP()
  ORDER BY p.effective_from DESC, p.id DESC LIMIT 1)`;

// ---- Beer types & versioned prices -------------------------------------------------
catalog.get('/beer-types', async (_req, res) => {
  res.json(await rows(pool, `SELECT b.id, b.name, b.active = 1 AS active, ${CURRENT_PRICE} AS price, ${PROMO('promo_price')} AS promoPrice, ${PROMO('ends_at')} AS promoEndsAt FROM beer_types b ORDER BY b.name`));
});

catalog.post('/beer-types', requirePermission('beer_type.manage'), async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(80), price: z.number().positive() }).parse(req.body);
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO beer_types (name) VALUES (?)', [b.name]);
    await exec(c, 'INSERT INTO beer_prices (beer_type_id, price_per_dozen, effective_from, created_by) VALUES (?,?,UTC_TIMESTAMP(),?)', [r.insertId, b.price, req.user!.id]);
    await exec(c, 'INSERT IGNORE INTO warehouse_stock (beer_type_id, dozens) VALUES (?,0)', [r.insertId]);
    await audit(c, req.user!.id, 'beer_type.create', 'beer_type', r.insertId, b);
    return r.insertId;
  });
  res.status(201).json({ id });
});

catalog.post('/beer-types/:id/prices', requirePermission('price.change'), async (req, res) => {
  const id = Number(req.params.id);
  const b = z.object({ price: z.number().positive(), effectiveFrom: z.string().datetime().optional() }).parse(req.body);
  if (!(await one(pool, 'SELECT id FROM beer_types WHERE id = ?', [id]))) throw new HttpError(404, 'Beer type not found');
  const from = b.effectiveFrom ? new Date(b.effectiveFrom) : new Date();
  await tx(async (c) => {
    // Append-only: old prices are never overwritten.
    await exec(c, 'INSERT INTO beer_prices (beer_type_id, price_per_dozen, effective_from, created_by) VALUES (?,?,?,?)', [id, b.price, from, req.user!.id]);
    await audit(c, req.user!.id, 'price.change', 'beer_type', id, { price: b.price, effectiveFrom: from.toISOString() });
  });
  res.status(201).json({ ok: true });
});

// Deactivate instead of delete: history stays valid.
catalog.patch('/beer-types/:id', requirePermission('beer_type.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  await tx(async (c) => {
    await exec(c, 'UPDATE beer_types SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    await audit(c, req.user!.id, active ? 'beer_type.activate' : 'beer_type.deactivate', 'beer_type', id);
  });
  res.json({ ok: true });
});

// ---- Customers (created on first sale; autocomplete to avoid near-duplicates) -------
catalog.get('/customers', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  res.json(await rows(pool, 'SELECT id, name FROM customers WHERE active = 1 AND name LIKE ? ORDER BY name LIMIT 10', [`%${q}%`]));
});

// ---- Vehicles (agents see the ones they supervise) -----------------------------------
catalog.get('/vehicles', requireRole('agent', 'management', 'warehouse'), async (req, res) => {
  const date = String(req.query.date ?? todayStr());
  const u = req.user!;
  res.json(
    await rows(
      pool,
      `SELECT v.id, v.plate, v.agent_id AS agentId, t.id AS tripId, t.status AS tripStatus
       FROM vehicles v LEFT JOIN trips t ON t.vehicle_id = v.id AND t.trip_date = ?
       ${u.role === 'agent' ? 'WHERE v.agent_id = ?' : ''} ORDER BY v.plate`,
      u.role === 'agent' ? [date, u.id] : [date],
    ),
  );
});

// ---- Customer record review & merge (agent privilege: customer.merge) ------------------------
catalog.get('/customers/admin', requireRole('agent', 'management'), async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  res.json(
    await rows(
      pool,
      `SELECT c.id, c.name, COUNT(s.id) AS salesCount, COALESCE(SUM(s.dozens*s.unit_price),0) AS total
       FROM customers c LEFT JOIN sales s ON s.customer_id = c.id
       WHERE c.active = 1 AND c.name LIKE ? GROUP BY c.id, c.name ORDER BY c.name LIMIT 100`,
      [`%${q}%`],
    ),
  );
});

// Nothing is deleted: the duplicate is deactivated and points at the surviving record; its sales move across.
catalog.post('/customers/merge', requirePermission('customer.merge'), async (req, res) => {
  const b = z.object({ sourceId: z.number().int(), targetId: z.number().int() }).parse(req.body);
  if (b.sourceId === b.targetId) throw new HttpError(400, 'Pick two different customers');
  const result = await tx(async (c) => {
    const src = await one(c, 'SELECT id, name FROM customers WHERE id = ? AND active = 1 FOR UPDATE', [b.sourceId]);
    const dst = await one(c, 'SELECT id, name FROM customers WHERE id = ? AND active = 1 FOR UPDATE', [b.targetId]);
    if (!src || !dst) throw new HttpError(404, 'Customer not found (already merged?)');
    const moved = await exec(c, 'UPDATE sales SET customer_id = ? WHERE customer_id = ?', [dst.id, src.id]);
    await exec(c, 'UPDATE customers SET merged_into_id = ? WHERE merged_into_id = ?', [dst.id, src.id]);
    await exec(c, 'UPDATE customers SET active = 0, merged_into_id = ? WHERE id = ?', [dst.id, src.id]);
    await audit(c, req.user!.id, 'customer.merge', 'customer', dst.id, { merged: src.name, into: dst.name, salesMoved: moved.affectedRows });
    return { into: dst.name, salesMoved: moved.affectedRows };
  });
  res.json(result);
});
