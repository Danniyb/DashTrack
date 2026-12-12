import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireRole } from '../auth';
import { todayStr } from '../config';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, idParam, qDate, zDate, zId } from '../http';
import { loadTrip } from '../services/access';

export const trips = Router();

const ITEMS_SQL = `SELECT ti.beer_type_id AS beerTypeId, b.name, ti.allocated_dozens AS allocated, ti.loaded_dozens AS loaded, ti.returned_dozens AS returned
  FROM trip_items ti JOIN beer_types b ON b.id = ti.beer_type_id WHERE ti.trip_id = ? ORDER BY b.name`;

/** Full trip record. The settlement (money handed in) is only included for roles that handle money. */
async function detail(id: number, withMoney = true) {
  const t = await one(
    pool,
    `SELECT t.id, t.vehicle_id AS vehicleId, v.plate, t.trip_date AS tripDate, t.status, t.reconciled_at AS reconciledAt,
            cb.name AS plannedBy, cb.role AS plannedByRole, ub.name AS updatedBy, t.updated_at AS updatedAt
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id JOIN users cb ON cb.id = t.created_by LEFT JOIN users ub ON ub.id = t.updated_by
     WHERE t.id = ?`,
    [id],
  );
  const items = await rows(pool, ITEMS_SQL, [id]);
  const settlement = await one(
    pool,
    `SELECT cash_deposited AS cashDeposited, bank_transfer_forwarded AS bankTransferForwarded,
            deposit_reference AS depositReference, submitted_at AS submittedAt FROM settlements WHERE trip_id = ?`,
    [id],
  );
  return { ...t, items, ...(withMoney ? { settlement: settlement ?? null } : {}) };
}

const stockDelta = (c: any, beerTypeId: number, delta: number) =>
  exec(c, 'INSERT INTO warehouse_stock (beer_type_id, dozens) VALUES (?,?) ON DUPLICATE KEY UPDATE dozens = dozens + VALUES(dozens)', [beerTypeId, delta]);

// List trips on a date (live fleet status)
trips.get('/', requireRole('agent', 'management', 'warehouse'), async (req, res) => {
  const date = qDate(req);
  const u = req.user!;
  res.json(
    await rows(
      pool,
      `SELECT t.id, t.vehicle_id AS vehicleId, v.plate, t.trip_date AS tripDate, t.status, cb.name AS plannedBy, cb.role AS plannedByRole,
              COALESCE((SELECT SUM(s.dozens*s.unit_price) FROM sales s WHERE s.trip_id = t.id),0) AS salesValue
       FROM trips t JOIN vehicles v ON v.id = t.vehicle_id JOIN users cb ON cb.id = t.created_by
       WHERE t.trip_date = ? ${u.role === 'agent' ? 'AND v.agent_id = ?' : ''} ORDER BY v.plate`,
      u.role === 'agent' ? [date, u.id] : [date],
    ),
  );
});

// Cashier: my vehicle's trip today (null if none)
trips.get('/mine', requireRole('cashier'), async (req, res) => {
  const date = qDate(req);
  const t = await one(pool, 'SELECT id FROM trips WHERE vehicle_id = ? AND trip_date = ?', [req.user!.vehicleId, date]);
  res.json(t ? await detail(t.id) : null);
});

trips.get('/:id', requireRole('cashier', 'agent', 'management', 'warehouse'), async (req, res) => {
  const t = await loadTrip(idParam(req), req.user!);
  // The warehouse man needs the plan and quantities, not the cash deposited.
  res.json(await detail(t.id, req.user!.role !== 'warehouse'));
});

const planItems = z
  .array(z.object({ beerTypeId: zId, allocatedDozens: z.number().int().min(0).max(100000) }))
  .min(1)
  .refine((a) => new Set(a.map((i) => i.beerTypeId)).size === a.length, 'Each beer type may appear only once')
  .refine((a) => a.some((i) => i.allocatedDozens > 0), 'Allocate at least one dozen');

async function checkBeerTypes(ids: number[]) {
  const found = await rows(pool, `SELECT id FROM beer_types WHERE active = 1 AND id IN (${ids.map(() => '?').join(',')})`, ids);
  if (found.length !== ids.length) throw new HttpError(400, 'Unknown or inactive beer type in the plan', 'VALIDATION_ERROR');
}

// FR-07: the agent (for a vehicle he supervises) or the FSR (any active vehicle) plans a trip. One trip per vehicle per date.
trips.post('/', requireRole('agent', 'fsr'), async (req, res) => {
  const b = z.object({ vehicleId: zId, date: zDate, items: planItems }).parse(req.body);
  const u = req.user!;
  const v = await one(pool, 'SELECT id, agent_id AS agentId, active FROM vehicles WHERE id = ?', [b.vehicleId]);
  if (!v) throw new HttpError(404, 'Vehicle not found');
  if (u.role === 'agent' && v.agentId !== u.id) throw new HttpError(403, 'Not a vehicle you supervise');
  if (!v.active) throw new HttpError(409, 'That vehicle is inactive');
  if (b.date < todayStr()) throw new HttpError(400, 'A trip cannot be planned for a past date', 'VALIDATION_ERROR');
  await checkBeerTypes(b.items.map((i) => i.beerTypeId));
  if (await one(pool, 'SELECT id FROM trips WHERE vehicle_id = ? AND trip_date = ?', [b.vehicleId, b.date]))
    throw new HttpError(409, 'That vehicle already has a trip on this date');
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO trips (vehicle_id, trip_date, created_by) VALUES (?,?,?)', [b.vehicleId, b.date, u.id]);
    for (const i of b.items.filter((x) => x.allocatedDozens > 0))
      await exec(c, 'INSERT INTO trip_items (trip_id, beer_type_id, allocated_dozens) VALUES (?,?,?)', [r.insertId, i.beerTypeId, i.allocatedDozens]);
    await audit(c, u.id, 'trip.plan', 'trip', r.insertId, { vehicleId: b.vehicleId, date: b.date, by: u.role, items: b.items });
    return r.insertId;
  });
  res.status(201).json({ id });
});

// FR-08: the agent changes the allocation of a planned trip (also one planned by the FSR) until loading is recorded.
trips.put('/:id/plan', requireRole('agent'), async (req, res) => {
  const id = idParam(req);
  const b = z.object({ items: planItems }).parse(req.body);
  await loadTrip(id, req.user!); // agent must supervise the vehicle
  await checkBeerTypes(b.items.map((i) => i.beerTypeId));
  await tx(async (c) => {
    // Lock the trip row so a loading recorded at the same moment cannot interleave with this edit.
    const t = await one(c, 'SELECT status FROM trips WHERE id = ? FOR UPDATE', [id]);
    if (t!.status !== 'planned') throw new HttpError(409, 'The plan is locked: the warehouse has already recorded the loading', 'CONFLICT');
    const before = await rows(c, 'SELECT beer_type_id AS beerTypeId, allocated_dozens AS allocatedDozens FROM trip_items WHERE trip_id = ? ORDER BY beer_type_id', [id]);
    await exec(c, 'DELETE FROM trip_items WHERE trip_id = ?', [id]); // planned trips have no loaded or returned quantities yet
    for (const i of b.items.filter((x) => x.allocatedDozens > 0))
      await exec(c, 'INSERT INTO trip_items (trip_id, beer_type_id, allocated_dozens) VALUES (?,?,?)', [id, i.beerTypeId, i.allocatedDozens]);
    await exec(c, 'UPDATE trips SET updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [req.user!.id, id]);
    await audit(c, req.user!.id, 'trip.plan_update', 'trip', id, { before, after: b.items });
  });
  res.json(await detail(id));
});

// Warehouse: record ACTUAL loaded quantities (independent of the agent's allocation)
trips.put('/:id/loading', requireRole('warehouse'), async (req, res) => {
  const id = idParam(req);
  const b = z.object({ items: z.array(z.object({ beerTypeId: zId, loadedDozens: z.number().int().min(0).max(100000) })).min(1) }).parse(req.body);
  await loadTrip(id, req.user!);
  const warnings: string[] = [];
  await tx(async (c) => {
    const t = await one(c, 'SELECT status FROM trips WHERE id = ? FOR UPDATE', [id]);
    if (t!.status !== 'planned' && t!.status !== 'loaded') throw new HttpError(409, 'Loading is closed for this trip');
    for (const i of b.items) {
      const prev = await one(c, 'SELECT loaded_dozens AS n FROM trip_items WHERE trip_id = ? AND beer_type_id = ?', [id, i.beerTypeId]);
      await exec(
        c,
        `INSERT INTO trip_items (trip_id, beer_type_id, allocated_dozens, loaded_dozens) VALUES (?,?,0,?)
         ON DUPLICATE KEY UPDATE loaded_dozens = VALUES(loaded_dozens)`,
        [id, i.beerTypeId, i.loadedDozens],
      );
      await stockDelta(c, i.beerTypeId, -(i.loadedDozens - (prev?.n ?? 0)));
      const left = await one(c, 'SELECT w.dozens, b.name FROM warehouse_stock w JOIN beer_types b ON b.id = w.beer_type_id WHERE w.beer_type_id = ?', [i.beerTypeId]);
      if (left && left.dozens < 0) warnings.push(`Depot stock for ${left.name} is now negative (${left.dozens}). Check the count.`);
    }
    await exec(c, "UPDATE trips SET status = 'loaded' WHERE id = ?", [id]);
  });
  res.json({ ok: true, warnings });
});

// Cashier: end of day — leftover stock + money handed in
trips.post('/:id/close', requireRole('cashier'), async (req, res) => {
  const id = idParam(req);
  const b = z
    .object({
      returns: z.array(z.object({ beerTypeId: zId, returnedDozens: z.number().int().min(0).max(100000) })),
      cashDeposited: z.number().min(0).max(1e9),
      bankTransferForwarded: z.number().min(0).max(1e9),
      depositReference: z.string().trim().max(80).optional(),
    })
    .parse(req.body);
  await loadTrip(id, req.user!);
  await tx(async (c) => {
    const t = await one(c, 'SELECT status FROM trips WHERE id = ? FOR UPDATE', [id]);
    if (t!.status === 'planned') throw new HttpError(409, 'Vehicle has not been loaded yet');
    if (t!.status === 'reconciled') throw new HttpError(409, 'Trip already reconciled');
    for (const r of b.returns) {
      const prev = await one(c, 'SELECT returned_dozens AS n FROM trip_items WHERE trip_id = ? AND beer_type_id = ?', [id, r.beerTypeId]);
      await exec(
        c,
        `INSERT INTO trip_items (trip_id, beer_type_id, returned_dozens) VALUES (?,?,?)
         ON DUPLICATE KEY UPDATE returned_dozens = VALUES(returned_dozens)`,
        [id, r.beerTypeId, r.returnedDozens],
      );
      await stockDelta(c, r.beerTypeId, r.returnedDozens - (prev?.n ?? 0)); // leftovers go back to depot
    }
    await exec(
      c,
      `INSERT INTO settlements (trip_id, cash_deposited, bank_transfer_forwarded, deposit_reference, submitted_by) VALUES (?,?,?,?,?)
       ON DUPLICATE KEY UPDATE cash_deposited = VALUES(cash_deposited), bank_transfer_forwarded = VALUES(bank_transfer_forwarded),
         deposit_reference = VALUES(deposit_reference), submitted_by = VALUES(submitted_by), submitted_at = CURRENT_TIMESTAMP`,
      [id, b.cashDeposited, b.bankTransferForwarded, b.depositReference ?? null, req.user!.id],
    );
    await exec(c, "UPDATE trips SET status = 'closed' WHERE id = ?", [id]);
  });
  res.json({ ok: true });
});

// Agent/management: the two reconciliation checks
import { computeReconciliation } from '../services/reconcile';

trips.get('/:id/reconciliation', requireRole('agent', 'management'), async (req, res) => {
  const t = await loadTrip(idParam(req), req.user!);
  res.json(await computeReconciliation(t.id));
});

// Agent: confirm reconciliation. Every mismatch is stored permanently with the agent's reason (reason optional).
trips.post('/:id/reconcile', requireRole('agent'), async (req, res) => {
  const b = z
    .object({
      reasons: z
        .array(z.object({ kind: z.enum(['money', 'stock']), beerTypeId: zId.optional(), reason: z.string().trim().max(255) }))
        .default([]),
    })
    .parse(req.body);
  const t = await loadTrip(idParam(req), req.user!);
  if (t.status !== 'closed') throw new HttpError(409, t.status === 'reconciled' ? 'Already reconciled' : 'Cashier has not closed the day yet');
  const rec = await computeReconciliation(t.id);
  const reasonFor = (kind: string, beerTypeId?: number) =>
    b.reasons.find((r) => r.kind === kind && (r.beerTypeId ?? null) === (beerTypeId ?? null))?.reason || null;
  await tx(async (c) => {
    const cur = await one(c, 'SELECT status FROM trips WHERE id = ? FOR UPDATE', [t.id]);
    if (cur!.status !== 'closed') throw new HttpError(409, 'Already reconciled');
    if (!rec.money.ok)
      await exec(c, 'INSERT INTO discrepancies (trip_id, kind, amount, reason, recorded_by) VALUES (?,?,?,?,?)', [t.id, 'money', rec.money.difference, reasonFor('money'), req.user!.id]);
    for (const s of rec.stock.filter((x) => !x.ok))
      await exec(c, 'INSERT INTO discrepancies (trip_id, kind, beer_type_id, amount, reason, recorded_by) VALUES (?,?,?,?,?,?)', [t.id, 'stock', s.beerTypeId, s.difference, reasonFor('stock', s.beerTypeId), req.user!.id]);
    await exec(c, "UPDATE trips SET status = 'reconciled', reconciled_by = ?, reconciled_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, t.id]);
    await audit(c, req.user!.id, 'trip.reconcile', 'trip', t.id, { moneyOk: rec.money.ok, stockOk: rec.stock.every((x) => x.ok) });
  });
  res.json({ ok: true });
});
