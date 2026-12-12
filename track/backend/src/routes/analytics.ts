import { Router } from 'express';
import { requireRole } from '../auth';
import { todayStr } from '../config';
import { pool, rows } from '../db';

export const analytics = Router();
export const reports = Router();

analytics.get('/', requireRole('agent', 'management'), async (req, res) => {
  const range = String(req.query.range ?? 'week');
  const since = range === 'all' ? new Date('2000-01-01T00:00:00Z') : new Date(Date.now() - (range === 'month' ? 30 : 7) * 864e5);
  const u = req.user!;
  const scope = u.role === 'agent' ? 'AND v.agent_id = ?' : '';
  const p = u.role === 'agent' ? [since, u.id] : [since];
  const base = `FROM sales s JOIN trips t ON t.id = s.trip_id JOIN vehicles v ON v.id = t.vehicle_id`;
  const customerQ = (order: string) =>
    rows(pool, `SELECT c.id, c.name, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base} JOIN customers c ON c.id = s.customer_id
      WHERE s.sold_at >= ? ${scope} GROUP BY c.id, c.name ORDER BY ${order} DESC LIMIT 10`, p);
  const [customersByValue, customersByDozens, beers, vehicles] = await Promise.all([
    customerQ('value'),
    customerQ('dozens'),
    rows(pool, `SELECT b.id, b.name, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base} JOIN beer_types b ON b.id = s.beer_type_id
      WHERE s.sold_at >= ? ${scope} GROUP BY b.id, b.name ORDER BY value DESC`, p),
    rows(pool, `SELECT v.id, v.plate, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base}
      WHERE s.sold_at >= ? ${scope} GROUP BY v.id, v.plate ORDER BY value DESC`, p),
  ]);
  const fleetToday = await rows(
    pool,
    `SELECT t.id, v.plate, t.status, COALESCE((SELECT SUM(s.dozens*s.unit_price) FROM sales s WHERE s.trip_id = t.id),0) AS salesValue,
            (SELECT COUNT(*) FROM sales s WHERE s.trip_id = t.id) AS salesCount
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.trip_date = ? ${scope.replace('AND', 'AND')} ORDER BY v.plate`,
    u.role === 'agent' ? [todayStr(), u.id] : [todayStr()],
  );
  res.json({ range, customersByValue, customersByDozens, beers, vehicles, fleetToday });
});

// Browsable discrepancy history (spot recurring shortages per vehicle)
reports.get('/discrepancies', requireRole('agent', 'management'), async (req, res) => {
  const u = req.user!;
  const where: string[] = [];
  const params: any[] = [];
  if (u.role === 'agent') { where.push('v.agent_id = ?'); params.push(u.id); }
  if (req.query.vehicleId) { where.push('v.id = ?'); params.push(Number(req.query.vehicleId)); }
  if (req.query.from) { where.push('t.trip_date >= ?'); params.push(String(req.query.from)); }
  if (req.query.to) { where.push('t.trip_date <= ?'); params.push(String(req.query.to)); }
  res.json(
    await rows(
      pool,
      `SELECT d.id, t.trip_date AS tripDate, v.plate, d.kind, b.name AS beerName, d.amount, d.reason, u.name AS recordedBy
       FROM discrepancies d JOIN trips t ON t.id = d.trip_id JOIN vehicles v ON v.id = t.vehicle_id
       JOIN users u ON u.id = d.recorded_by LEFT JOIN beer_types b ON b.id = d.beer_type_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.trip_date DESC, d.id DESC LIMIT 200`,
      params,
    ),
  );
});

reports.get('/audit', requireRole('management'), async (_req, res) => {
  res.json(await rows(pool, `SELECT a.id, a.action, a.entity, a.entity_id AS entityId, a.details, a.created_at AS at, u.name AS userName
    FROM audit_log a JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200`));
});
