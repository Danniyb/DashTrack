import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requirePermission, requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, idParam, page, qDate, qText, setTotal, zId } from '../http';
import { permsFor } from '../services/permissions';
import { todayStr } from '../config';

export const catalog = Router();

const PROMO = (col: string) => `(SELECT pr.${col} FROM promotions pr WHERE pr.beer_type_id = b.id AND pr.starts_at <= UTC_TIMESTAMP()
  AND pr.ends_at > UTC_TIMESTAMP() AND pr.cancelled_at IS NULL ORDER BY pr.starts_at DESC, pr.id DESC LIMIT 1)`;

const CURRENT_PRICE = `(SELECT p.price_per_dozen FROM beer_prices p
  WHERE p.beer_type_id = b.id AND p.effective_from <= UTC_TIMESTAMP()
  ORDER BY p.effective_from DESC, p.id DESC LIMIT 1)`;

// ---- Beer types & versioned prices -------------------------------------------------
// Prices are needed by every business role; the System Admin has no access to commercial data.
catalog.get('/beer-types', requireRole('cashier', 'warehouse', 'agent', 'management', 'fsr'), async (_req, res) => {
  res.json(await rows(pool, `SELECT b.id, b.name, b.active = 1 AS active, ${CURRENT_PRICE} AS price, ${PROMO('promo_price')} AS promoPrice, ${PROMO('ends_at')} AS promoEndsAt FROM beer_types b ORDER BY b.name`));
});

catalog.post('/beer-types', requirePermission('beer_type.manage'), async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(80), price: z.number().positive().max(1e7) }).parse(req.body);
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
  const id = idParam(req);
  const b = z.object({ price: z.number().positive().max(1e7), effectiveFrom: z.string().datetime().optional() }).parse(req.body);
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
  const id = idParam(req);
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  await tx(async (c) => {
    await exec(c, 'UPDATE beer_types SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    await audit(c, req.user!.id, active ? 'beer_type.activate' : 'beer_type.deactivate', 'beer_type', id);
  });
  res.json({ ok: true });
});

// ---- Customers (created on first sale; autocomplete to avoid near-duplicates) -------
catalog.get('/customers', requireRole('cashier', 'agent', 'management', 'fsr'), async (req, res) => {
  const q = qText(req);
  res.json(await rows(pool, 'SELECT id, name FROM customers WHERE active = 1 AND name LIKE ? ORDER BY name LIMIT 10', [`%${q}%`]));
});

// ---- Vehicles (agents see the ones they supervise) -----------------------------------
catalog.get('/vehicles', requireRole('agent', 'management', 'warehouse', 'fsr'), async (req, res) => {
  const date = qDate(req);
  const u = req.user!;
  res.json(
    await rows(
      pool,
      `SELECT v.id, v.plate, v.agent_id AS agentId, t.id AS tripId, t.status AS tripStatus
       FROM vehicles v LEFT JOIN trips t ON t.vehicle_id = v.id AND t.trip_date = ?
       WHERE v.active = 1 ${u.role === 'agent' ? 'AND v.agent_id = ?' : ''} ORDER BY v.plate`,
      u.role === 'agent' ? [date, u.id] : [date],
    ),
  );
});

// ---- Customer record review & merge (agent privilege: customer.merge) ------------------------
catalog.get('/customers/admin', requireRole('agent', 'management'), async (req, res) => {
  const q = qText(req);
  const pg = page(req, 100);
  const total = await one(pool, 'SELECT COUNT(*) AS n FROM customers WHERE active = 1 AND name LIKE ?', [`%${q}%`]);
  setTotal(res, Number(total!.n)).json(
    await rows(
      pool,
      `SELECT c.id, c.name, COUNT(s.id) AS salesCount, COALESCE(SUM(s.dozens*s.unit_price),0) AS total
       FROM customers c LEFT JOIN sales s ON s.customer_id = c.id
       WHERE c.active = 1 AND c.name LIKE ? GROUP BY c.id, c.name ORDER BY c.name${pg.sql}`,
      [`%${q}%`],
    ),
  );
});

// Nothing is deleted: the duplicate is deactivated and points at the surviving record; its sales move across.
catalog.post('/customers/merge', requirePermission('customer.merge'), async (req, res) => {
  const b = z.object({ sourceId: zId, targetId: zId }).parse(req.body);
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

// ---- Vehicle administration -----------------------------------------------------------------
// Full list (incl. inactive) with the supervising agent and current cashier. Agents see only their own.
catalog.get('/vehicles/all', requireRole('agent', 'management', 'admin'), async (req, res) => {
  const u = req.user!;
  res.json(
    await rows(
      pool,
      `SELECT v.id, v.plate, v.active = 1 AS active, v.agent_id AS agentId, a.name AS agentName,
        (SELECT c.name FROM users c WHERE c.vehicle_id = v.id AND c.role = 'cashier' AND c.active = 1 LIMIT 1) AS cashierName
       FROM vehicles v LEFT JOIN users a ON a.id = v.agent_id
       ${u.role === 'agent' ? 'WHERE v.agent_id = ?' : ''} ORDER BY v.active DESC, v.plate`,
      u.role === 'agent' ? [u.id] : [],
    ),
  );
});

// Management: any agent. Agent: only with the "vehicle.add" permission, and only under themselves.
catalog.post('/vehicles', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const b = z
    .object({
      plate: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9 -]{1,18}[A-Z0-9]$/, 'Plate: 3-20 letters, digits, spaces or dashes'),
      agentId: z.number().int().optional(),
    })
    .parse(req.body);
  const u = req.user!;
  if (u.role === 'agent') {
    if (!(await permsFor(u)).includes('vehicle.add')) throw new HttpError(403, "You don't have permission to add vehicles. Ask management.");
    if (b.agentId !== undefined && b.agentId !== u.id) throw new HttpError(403, 'Agents can only add vehicles under themselves');
  }
  const agentId = u.role === 'agent' ? u.id : b.agentId;
  if (!agentId) throw new HttpError(400, 'Choose the supervising agent');
  if (!(await one(pool, "SELECT id FROM users WHERE id = ? AND role = 'agent' AND active = 1", [agentId]))) throw new HttpError(404, 'Active agent not found');
  if (await one(pool, 'SELECT id FROM vehicles WHERE plate = ?', [b.plate])) throw new HttpError(409, `Vehicle ${b.plate} already exists`);
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO vehicles (plate, agent_id) VALUES (?,?)', [b.plate, agentId]);
    await audit(c, u.id, 'vehicle.create', 'vehicle', r.insertId, { plate: b.plate, agentId, createdBy: u.role });
    return r.insertId;
  });
  res.status(201).json({ id, plate: b.plate });
});

// Management or System Admin. Inactive vehicles can't get new trips; their history is untouched.
catalog.post('/vehicles/:id/active', requireRole('management', 'admin'), async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const v = await one(pool, 'SELECT id, plate FROM vehicles WHERE id = ?', [idParam(req)]);
  if (!v) throw new HttpError(404, 'Vehicle not found');
  await tx(async (c) => {
    await exec(c, 'UPDATE vehicles SET active = ? WHERE id = ?', [active ? 1 : 0, v.id]);
    await audit(c, req.user!.id, active ? 'vehicle.activate' : 'vehicle.deactivate', 'vehicle', v.id, { plate: v.plate });
  });
  res.json({ ok: true });
});

// Reassign the supervising agent of a vehicle (management or System Admin). Its trip history is unchanged.
catalog.patch('/vehicles/:id', requireRole('management', 'admin'), async (req, res) => {
  const id = idParam(req);
  const b = z.object({ agentId: zId }).parse(req.body);
  const v = await one(pool, 'SELECT id, plate, agent_id AS agentId FROM vehicles WHERE id = ?', [id]);
  if (!v) throw new HttpError(404, 'Vehicle not found');
  if (!(await one(pool, "SELECT id FROM users WHERE id = ? AND role = 'agent' AND active = 1", [b.agentId]))) throw new HttpError(404, 'Active agent not found');
  await tx(async (c) => {
    await exec(c, 'UPDATE vehicles SET agent_id = ? WHERE id = ?', [b.agentId, id]);
    await audit(c, req.user!.id, 'vehicle.assign_agent', 'vehicle', id, { plate: v.plate, from: v.agentId, to: b.agentId });
  });
  res.json({ ok: true });
});
