import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireRole } from '../auth';
import { todayStr } from '../config';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError } from '../http';
import { loadTrip } from '../services/access';

export const trips = Router();

const ITEMS_SQL = `SELECT ti.beer_type_id AS beerTypeId, b.name, ti.allocated_dozens AS allocated, ti.loaded_dozens AS loaded, ti.returned_dozens AS returned
  FROM trip_items ti JOIN beer_types b ON b.id = ti.beer_type_id WHERE ti.trip_id = ? ORDER BY b.name`;

async function detail(id: number) {
  const t = await one(
    pool,
    `SELECT t.id, t.vehicle_id AS vehicleId, v.plate, t.trip_date AS tripDate, t.status, t.reconciled_at AS reconciledAt
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ?`,
    [id],
  );
  const items = await rows(pool, ITEMS_SQL, [id]);
  const settlement = await one(
    pool,
    `SELECT cash_deposited AS cashDeposited, bank_transfer_forwarded AS bankTransferForwarded,
            deposit_reference AS depositReference, submitted_at AS submittedAt FROM settlements WHERE trip_id = ?`,
    [id],
  );
  return { ...t, items, settlement: settlement ?? null };
}

const stockDelta = (c: any, beerTypeId: number, delta: number) =>
  exec(c, 'INSERT INTO warehouse_stock (beer_type_id, dozens) VALUES (?,?) ON DUPLICATE KEY UPDATE dozens = dozens + VALUES(dozens)', [beerTypeId, delta]);

// List trips on a date (live fleet status)
trips.get('/', requireRole('agent', 'management', 'warehouse'), async (req, res) => {
  const date = String(req.query.date ?? todayStr());
  const u = req.user!;
  res.json(
    await rows(
      pool,
      `SELECT t.id, t.vehicle_id AS vehicleId, v.plate, t.trip_date AS tripDate, t.status,
              COALESCE((SELECT SUM(s.dozens*s.unit_price) FROM sales s WHERE s.trip_id = t.id),0) AS salesValue
       FROM trips t JOIN vehicles v ON v.id = t.vehicle_id
       WHERE t.trip_date = ? ${u.role === 'agent' ? 'AND v.agent_id = ?' : ''} ORDER BY v.plate`,
      u.role === 'agent' ? [date, u.id] : [date],
    ),
  );
});

// Cashier: my vehicle's trip today (null if none)
trips.get('/mine', requireRole('cashier'), async (req, res) => {
  const date = String(req.query.date ?? todayStr());
  const t = await one(pool, 'SELECT id FROM trips WHERE vehicle_id = ? AND trip_date = ?', [req.user!.vehicleId, date]);
  res.json(t ? await detail(t.id) : null);
});

trips.get('/:id', async (req, res) => {
  const t = await loadTrip(Number(req.params.id), req.user!);
  res.json(await detail(t.id));
});

// Agent: allocate stock per beer type for a vehicle's day
trips.post('/', requireRole('agent'), async (req, res) => {
  const b = z
    .object({
      vehicleId: z.number().int(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      items: z.array(z.object({ beerTypeId: z.number().int(), allocatedDozens: z.number().int().min(0) })).min(1),
    })
    .parse(req.body);
  const v = await one(pool, 'SELECT id, agent_id AS agentId FROM vehicles WHERE id = ?', [b.vehicleId]);
  if (!v || v.agentId !== req.user!.id) throw new HttpError(403, 'Not a vehicle you supervise');
  if (await one(pool, 'SELECT id FROM trips WHERE vehicle_id = ? AND trip_date = ?', [b.vehicleId, b.date]))
    throw new HttpError(409, 'That vehicle already has a trip on this date');
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO trips (vehicle_id, trip_date, created_by) VALUES (?,?,?)', [b.vehicleId, b.date, req.user!.id]);
    for (const i of b.items.filter((x) => x.allocatedDozens > 0))
      await exec(c, 'INSERT INTO trip_items (trip_id, beer_type_id, allocated_dozens) VALUES (?,?,?)', [r.insertId, i.beerTypeId, i.allocatedDozens]);
    return r.insertId;
  });
  res.status(201).json({ id });
});

// Warehouse: record ACTUAL loaded quantities (independent of the agent's allocation)
trips.put('/:id/loading', requireRole('warehouse'), async (req, res) => {
  const id = Number(req.params.id);
  const b = z.object({ items: z.array(z.object({ beerTypeId: z.number().int(), loadedDozens: z.number().int().min(0) })).min(1) }).parse(req.body);
  const t = await loadTrip(id, req.user!);
  if (t.status !== 'planned' && t.status !== 'loaded') throw new HttpError(409, 'Loading is closed for this trip');
  const warnings: string[] = [];
  await tx(async (c) => {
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
  const id = Number(req.params.id);
  const b = z
    .object({
      returns: z.array(z.object({ beerTypeId: z.number().int(), returnedDozens: z.number().int().min(0) })),
      cashDeposited: z.number().min(0),
      bankTransferForwarded: z.number().min(0),
      depositReference: z.string().max(80).optional(),
    })
    .parse(req.body);
  const t = await loadTrip(id, req.user!);
  if (t.status === 'planned') throw new HttpError(409, 'Vehicle has not been loaded yet');
  if (t.status === 'reconciled') throw new HttpError(409, 'Trip already reconciled');
  await tx(async (c) => {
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
  const t = await loadTrip(Number(req.params.id), req.user!);
  res.json(await computeReconciliation(t.id));
});

// Agent: confirm reconciliation. Every mismatch is stored permanently with the agent's reason (reason optional).
trips.post('/:id/reconcile', requireRole('agent'), async (req, res) => {
  const b = z
    .object({
      reasons: z
        .array(z.object({ kind: z.enum(['money', 'stock']), beerTypeId: z.number().int().optional(), reason: z.string().trim().max(255) }))
        .default([]),
    })
    .parse(req.body);
  const t = await loadTrip(Number(req.params.id), req.user!);
  if (t.status !== 'closed') throw new HttpError(409, t.status === 'reconciled' ? 'Already reconciled' : 'Cashier has not closed the day yet');
  const rec = await computeReconciliation(t.id);
  const reasonFor = (kind: string, beerTypeId?: number) =>
    b.reasons.find((r) => r.kind === kind && (r.beerTypeId ?? null) === (beerTypeId ?? null))?.reason || null;
  await tx(async (c) => {
    if (!rec.money.ok)
      await exec(c, 'INSERT INTO discrepancies (trip_id, kind, amount, reason, recorded_by) VALUES (?,?,?,?,?)', [t.id, 'money', rec.money.difference, reasonFor('money'), req.user!.id]);
    for (const s of rec.stock.filter((x) => !x.ok))
      await exec(c, 'INSERT INTO discrepancies (trip_id, kind, beer_type_id, amount, reason, recorded_by) VALUES (?,?,?,?,?,?)', [t.id, 'stock', s.beerTypeId, s.difference, reasonFor('stock', s.beerTypeId), req.user!.id]);
    await exec(c, "UPDATE trips SET status = 'reconciled', reconciled_by = ?, reconciled_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, t.id]);
    await audit(c, req.user!.id, 'trip.reconcile', 'trip', t.id, { moneyOk: rec.money.ok, stockOk: rec.stock.every((x) => x.ok) });
  });
  res.json({ ok: true });
});
