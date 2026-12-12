import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { one, pool, rows } from '../db';
import { HttpError, idParam, page, qDate, setTotal, zDate } from '../http';
import { rankings } from '../services/rankings';

/**
 * Endpoints for the FSR (Fabrica Sales Representative) of Dashen Brewery Company.
 * FR-37 / NFR-04: only trips the agent has reconciled, and only sales data (beer type, customer, vehicle,
 * dozens, price per dozen, sales value). These queries never read settlements, expenses, discrepancies
 * or the payment method of a sale, so no money data can leave the server through them.
 */
export const fsr = Router();
fsr.use(requireRole('fsr'));

const RECONCILED = "t.status = 'reconciled'";

// Confirmed trips, newest first, with their sales totals.
fsr.get('/trips', async (req, res) => {
  const f = z.object({ from: zDate.optional(), to: zDate.optional() }).parse({ from: req.query.from || undefined, to: req.query.to || undefined });
  const pg = page(req, 50);
  const where = [RECONCILED];
  const params: unknown[] = [];
  if (f.from) { where.push('t.trip_date >= ?'); params.push(f.from); }
  if (f.to) { where.push('t.trip_date <= ?'); params.push(f.to); }
  const w = `WHERE ${where.join(' AND ')}`;
  const total = await one(pool, `SELECT COUNT(*) AS n FROM trips t ${w}`, params);
  const list = await rows(
    pool,
    `SELECT t.id, t.trip_date AS tripDate, v.plate, t.reconciled_at AS confirmedAt,
            COALESCE(SUM(s.dozens),0) AS dozens, COALESCE(SUM(s.dozens*s.unit_price),0) AS salesValue, COUNT(s.id) AS salesCount
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN sales s ON s.trip_id = t.id
     ${w} GROUP BY t.id, t.trip_date, v.plate, t.reconciled_at ORDER BY t.trip_date DESC, v.plate${pg.sql}`,
    params,
  );
  setTotal(res, Number(total!.n)).json(list.map((t) => ({ ...t, dozens: Number(t.dozens), salesValue: Number(t.salesValue), salesCount: Number(t.salesCount) })));
});

// One confirmed trip: sales by beer type, by customer, and each sale line (no payment method, no references).
fsr.get('/trips/:id', async (req, res) => {
  const id = idParam(req);
  const t = await one(
    pool,
    `SELECT t.id, t.trip_date AS tripDate, v.plate, t.reconciled_at AS confirmedAt FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ? AND ${RECONCILED}`,
    [id],
  );
  // Same answer for "does not exist" and "not confirmed yet", so unconfirmed trips are not revealed.
  if (!t) throw new HttpError(404, 'No confirmed trip with that id');
  const byBeer = await rows(
    pool,
    `SELECT b.name AS beerType, s.unit_price AS pricePerDozen, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS salesValue
     FROM sales s JOIN beer_types b ON b.id = s.beer_type_id WHERE s.trip_id = ? GROUP BY b.name, s.unit_price ORDER BY b.name, s.unit_price`,
    [id],
  );
  const byCustomer = await rows(
    pool,
    `SELECT c.name AS customer, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS salesValue
     FROM sales s JOIN customers c ON c.id = s.customer_id WHERE s.trip_id = ? GROUP BY c.id, c.name ORDER BY salesValue DESC, c.name`,
    [id],
  );
  const lines = await rows(
    pool,
    `SELECT s.sold_at AS soldAt, c.name AS customer, b.name AS beerType, s.dozens, s.unit_price AS pricePerDozen, s.dozens*s.unit_price AS salesValue
     FROM sales s JOIN customers c ON c.id = s.customer_id JOIN beer_types b ON b.id = s.beer_type_id WHERE s.trip_id = ? ORDER BY s.sold_at, s.synced_at`,
    [id],
  );
  const n = (r: any[]) => r.map((x) => ({ ...x, dozens: Number(x.dozens), salesValue: Number(x.salesValue) }));
  const totals = lines.reduce((a, l) => ({ dozens: a.dozens + Number(l.dozens), salesValue: a.salesValue + Number(l.salesValue) }), { dozens: 0, salesValue: 0 });
  res.json({ ...t, totals, byBeer: n(byBeer), byCustomer: n(byCustomer), lines: n(lines) });
});

// FR-38 for the FSR: rankings over confirmed trips only.
fsr.get('/analytics', async (req, res) => {
  const range = z.enum(['week', 'month', 'all']).default('week').parse(req.query.range || undefined);
  res.json(await rankings(range, { sql: `AND ${RECONCILED}`, params: [] }));
});

// FR-07 support: the trips planned for a date, with the plan only (no sales before confirmation).
fsr.get('/plans', async (req, res) => {
  const date = qDate(req);
  const list = await rows(
    pool,
    `SELECT t.id, t.vehicle_id AS vehicleId, v.plate, t.trip_date AS tripDate, t.status, cb.name AS plannedBy, cb.role AS plannedByRole,
            ub.name AS updatedBy, t.updated_at AS updatedAt
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id JOIN users cb ON cb.id = t.created_by LEFT JOIN users ub ON ub.id = t.updated_by
     WHERE t.trip_date = ? ORDER BY v.plate`,
    [date],
  );
  for (const t of list)
    t.items = await rows(pool, 'SELECT ti.beer_type_id AS beerTypeId, b.name, ti.allocated_dozens AS allocated FROM trip_items ti JOIN beer_types b ON b.id = ti.beer_type_id WHERE ti.trip_id = ? ORDER BY b.name', [t.id]);
  res.json(list);
});
