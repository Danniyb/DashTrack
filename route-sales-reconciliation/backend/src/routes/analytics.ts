import { Router } from 'express';
import { requireRole } from '../auth';
import { todayStr } from '../config';
import { z } from 'zod';
import { one, pool, rows } from '../db';
import { page, setTotal, zDate, zId } from '../http';
import { rankings } from '../services/rankings';

export const analytics = Router();
export const reports = Router();

analytics.get('/', requireRole('agent', 'management'), async (req, res) => {
  const range = z.enum(['week', 'month', 'all']).default('week').parse(req.query.range || undefined);
  const u = req.user!;
  const agent = u.role === 'agent';
  const ranked = await rankings(range, agent ? { sql: 'AND v.agent_id = ?', params: [u.id] } : { sql: '', params: [] });
  // FR-36: today's status and sales value of each vehicle's trip.
  const fleetToday = await rows(
    pool,
    `SELECT t.id, v.plate, t.status, COALESCE((SELECT SUM(s.dozens*s.unit_price) FROM sales s WHERE s.trip_id = t.id),0) AS salesValue,
            (SELECT COUNT(*) FROM sales s WHERE s.trip_id = t.id) AS salesCount
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.trip_date = ? ${agent ? 'AND v.agent_id = ?' : ''} ORDER BY v.plate`,
    agent ? [todayStr(), u.id] : [todayStr()],
  );
  res.json({ ...ranked, fleetToday });
});

// Browsable discrepancy history (spot recurring shortages per vehicle)
reports.get('/discrepancies', requireRole('agent', 'management'), async (req, res) => {
  const u = req.user!;
  const f = z.object({ vehicleId: zId.optional(), from: zDate.optional(), to: zDate.optional(), kind: z.enum(['money', 'stock']).optional() })
    .parse({ vehicleId: req.query.vehicleId || undefined, from: req.query.from || undefined, to: req.query.to || undefined, kind: req.query.kind || undefined });
  const pg = page(req, 200);
  const where: string[] = [];
  const params: any[] = [];
  if (u.role === 'agent') { where.push('v.agent_id = ?'); params.push(u.id); }
  if (f.vehicleId) { where.push('v.id = ?'); params.push(f.vehicleId); }
  if (f.from) { where.push('t.trip_date >= ?'); params.push(f.from); }
  if (f.to) { where.push('t.trip_date <= ?'); params.push(f.to); }
  if (f.kind) { where.push('d.kind = ?'); params.push(f.kind); }
  const from = `FROM discrepancies d JOIN trips t ON t.id = d.trip_id JOIN vehicles v ON v.id = t.vehicle_id
       JOIN users u ON u.id = d.recorded_by LEFT JOIN beer_types b ON b.id = d.beer_type_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  const total = await one(pool, `SELECT COUNT(*) AS n ${from}`, params);
  setTotal(res, Number(total!.n)).json(
    await rows(pool, `SELECT d.id, t.trip_date AS tripDate, v.plate, d.kind, b.name AS beerName, d.amount, d.reason, u.name AS recordedBy
       ${from} ORDER BY t.trip_date DESC, d.id DESC${pg.sql}`, params),
  );
});

reports.get('/audit', requireRole('management'), async (req, res) => {
  const pg = page(req, 200);
  const total = await one(pool, 'SELECT COUNT(*) AS n FROM audit_log');
  setTotal(res, Number(total!.n)).json(
    await rows(pool, `SELECT a.id, a.action, a.entity, a.entity_id AS entityId, a.details, a.created_at AS at, u.name AS userName
    FROM audit_log a JOIN users u ON u.id = a.user_id ORDER BY a.id DESC${pg.sql}`),
  );
});
