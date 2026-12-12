import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { exec, one, pool, rows } from '../db';
import { page, setTotal } from '../http';

export const highlights = Router();

const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v); // MariaDB returns JSON as text

// Agent pushes a snapshot of the last 7 days (for the vehicles they supervise) plus an optional note.
highlights.post('/', requireRole('agent'), async (req, res) => {
  const { message } = z.object({ message: z.string().trim().max(500).optional() }).parse(req.body);
  const since = new Date(Date.now() - 7 * 864e5);
  const from = `FROM sales s JOIN trips t ON t.id = s.trip_id JOIN vehicles v ON v.id = t.vehicle_id`;
  const where = 'WHERE s.sold_at >= ? AND v.agent_id = ?';
  const p = [since, req.user!.id];
  const top = (join: string, name: string, group: string) =>
    one(pool, `SELECT ${name} AS name, SUM(s.dozens*s.unit_price) AS value ${from} ${join} ${where} GROUP BY ${group} ORDER BY value DESC LIMIT 1`, p);
  const totals = await one(pool, `SELECT COALESCE(SUM(s.dozens),0) AS dozens, COALESCE(SUM(s.dozens*s.unit_price),0) AS value ${from} ${where}`, p);
  const snapshot = {
    period: 'last 7 days',
    totalValue: totals!.value,
    totalDozens: Number(totals!.dozens),
    topBeer: await top('JOIN beer_types b ON b.id = s.beer_type_id', 'b.name', 'b.id, b.name'),
    topVehicle: await top('', 'v.plate', 'v.id, v.plate'),
    topCustomer: await top('JOIN customers c ON c.id = s.customer_id', 'c.name', 'c.id, c.name'),
  };
  const r = await exec(pool, 'INSERT INTO highlights (agent_id, message, snapshot) VALUES (?,?,?)', [req.user!.id, message || null, JSON.stringify(snapshot)]);
  res.status(201).json({ id: r.insertId });
});

highlights.get('/', requireRole('agent', 'management'), async (req, res) => {
  const mine = req.user!.role === 'agent';
  const pg = page(req, 30);
  setTotal(res, Number((await one(pool, `SELECT COUNT(*) AS n FROM highlights ${mine ? 'WHERE agent_id = ?' : ''}`, mine ? [req.user!.id] : []))!.n));
  const list = await rows(
    pool,
    `SELECT h.id, u.name AS agentName, h.message, h.snapshot, h.created_at AS at
     FROM highlights h JOIN users u ON u.id = h.agent_id ${mine ? 'WHERE h.agent_id = ?' : ''} ORDER BY h.id DESC${pg.sql}`,
    mine ? [req.user!.id] : [],
  );
  res.json(list.map((h) => ({ ...h, snapshot: parse(h.snapshot) })));
});
