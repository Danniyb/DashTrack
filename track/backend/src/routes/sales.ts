import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { config } from '../config';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError } from '../http';
import { loadTrip } from '../services/access';
import { priceAt } from '../services/pricing';

export const sales = Router();
export const expenses = Router();

const uuid = z.string().uuid();

// ---- Sales: idempotent on the client-generated id (safe to retry after offline sync) ----
sales.post('/', requireRole('cashier'), async (req, res) => {
  const b = z
    .object({
      id: uuid,
      tripId: z.number().int(),
      beerTypeId: z.number().int(),
      customerName: z.string().trim().min(1).max(160),
      dozens: z.number().int().min(1),
      paymentMethod: z.enum(['cash', 'bank_transfer']),
      bankReference: z.string().max(80).optional(),
      soldAt: z.string().datetime(),
    })
    .parse(req.body);
  const trip = await loadTrip(b.tripId, req.user!);
  if (trip.status === 'planned') throw new HttpError(409, 'Vehicle has not been loaded yet');
  if (trip.status === 'reconciled') throw new HttpError(409, 'Trip already reconciled — sale rejected');
  if (await one(pool, 'SELECT id FROM sales WHERE id = ?', [b.id])) return res.json({ id: b.id, duplicate: true });

  const soldAt = new Date(b.soldAt);
  // Price (promotion if one was running, else base) in force at the moment of sale; frozen onto the record.
  const price = await priceAt(pool, b.beerTypeId, soldAt);
  if (!price) throw new HttpError(422, 'No price set for this beer type');

  try {
    await tx(async (c) => {
      let cust: { id: number } | undefined = undefined;
      const found = await one(c, 'SELECT id, merged_into_id AS mergedInto FROM customers WHERE name = ?', [b.customerName]);
      if (found) cust = { id: found.mergedInto ?? found.id }; // a merged record redirects to the surviving one
      else {
        const r = await exec(c, 'INSERT INTO customers (name, created_by) VALUES (?,?)', [b.customerName, req.user!.id]);
        cust = { id: r.insertId };
      }
      await exec(
        c,
        `INSERT INTO sales (id, trip_id, beer_type_id, customer_id, dozens, unit_price, promotion_id, payment_method, bank_reference, sold_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [b.id, b.tripId, b.beerTypeId, cust.id, b.dozens, price.price, price.promotionId, b.paymentMethod, b.bankReference ?? null, soldAt, req.user!.id],
      );
    });
  } catch (e: any) {
    if (e.code === 'ER_DUP_ENTRY' && (await one(pool, 'SELECT id FROM sales WHERE id = ?', [b.id]))) return res.json({ id: b.id, duplicate: true });
    throw e;
  }
  res.status(201).json({ id: b.id, unitPrice: price.price });
});

sales.get('/', requireRole('cashier', 'agent', 'management'), async (req, res) => {
  const trip = await loadTrip(Number(req.query.tripId), req.user!);
  res.json(
    await rows(
      pool,
      `SELECT s.id, s.beer_type_id AS beerTypeId, b.name AS beerName, c.name AS customerName, s.dozens, s.unit_price AS unitPrice,
              s.dozens * s.unit_price AS total, s.promotion_id IS NOT NULL AS promo, s.payment_method AS paymentMethod, s.bank_reference AS bankReference, s.sold_at AS soldAt
       FROM sales s JOIN beer_types b ON b.id = s.beer_type_id JOIN customers c ON c.id = s.customer_id
       WHERE s.trip_id = ? ORDER BY s.sold_at`,
      [trip.id],
    ),
  );
});

// ---- Expenses -------------------------------------------------------------------------
expenses.post('/', requireRole('cashier'), async (req, res) => {
  const b = z
    .object({ id: uuid, tripId: z.number().int(), amount: z.number().positive(), description: z.string().trim().min(1).max(255), incurredAt: z.string().datetime() })
    .parse(req.body);
  const trip = await loadTrip(b.tripId, req.user!);
  if (trip.status === 'planned') throw new HttpError(409, 'Vehicle has not been loaded yet');
  if (trip.status === 'reconciled') throw new HttpError(409, 'Trip already reconciled — expense rejected');
  if (await one(pool, 'SELECT id FROM expenses WHERE id = ?', [b.id])) return res.json({ id: b.id, duplicate: true });
  try {
    await exec(pool, 'INSERT INTO expenses (id, trip_id, amount, description, incurred_at, created_by) VALUES (?,?,?,?,?,?)', [
      b.id, b.tripId, b.amount, b.description, new Date(b.incurredAt), req.user!.id,
    ]);
  } catch (e: any) {
    if (e.code === 'ER_DUP_ENTRY') return res.json({ id: b.id, duplicate: true });
    throw e;
  }
  res.status(201).json({ id: b.id });
});

expenses.get('/', requireRole('cashier', 'agent', 'management'), async (req, res) => {
  const trip = await loadTrip(Number(req.query.tripId), req.user!);
  const list = await rows(
    pool,
    'SELECT id, amount, description, incurred_at AS incurredAt, status, note FROM expenses WHERE trip_id = ? ORDER BY incurred_at',
    [trip.id],
  );
  const dayTotal = list.reduce((s, e) => s + e.amount, 0);
  // Non-blocking anomaly flag: single expense or day total above the management-set threshold.
  res.json(list.map((e) => ({ ...e, anomaly: e.amount > config.expenseFlagThreshold || dayTotal > config.expenseFlagThreshold })));
});

// Agent checks the physical receipt and marks the claim verified or flagged.
expenses.patch('/:id', requireRole('agent'), async (req, res) => {
  const b = z.object({ status: z.enum(['verified', 'flagged']), note: z.string().max(255).optional() }).parse(req.body);
  const e = await one(pool, 'SELECT trip_id AS tripId FROM expenses WHERE id = ?', [req.params.id]);
  if (!e) throw new HttpError(404, 'Expense not found');
  await loadTrip(e.tripId, req.user!);
  await exec(pool, 'UPDATE expenses SET status = ?, note = ?, verified_by = ?, verified_at = UTC_TIMESTAMP() WHERE id = ?', [b.status, b.note ?? null, req.user!.id, req.params.id]);
  res.json({ ok: true });
});
