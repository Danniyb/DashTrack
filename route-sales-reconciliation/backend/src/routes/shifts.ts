import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { todayStr } from '../config';
import { exec, one, pool, rows } from '../db';
import { HttpError, idParam, qTripId } from '../http';
import { loadTrip } from '../services/access';

export const shifts = Router();

const openShift = (userId: number) =>
  one(pool, 'SELECT id, trip_id AS tripId, started_at AS startedAt FROM shifts WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1', [userId]);

shifts.get('/active', requireRole('cashier'), async (req, res) => res.json((await openShift(req.user!.id)) ?? null));

// Start Shift: one open shift per cashier; starting again just returns the open one.
shifts.post('/start', requireRole('cashier'), async (req, res) => {
  const existing = await openShift(req.user!.id);
  if (existing) return res.json(existing);
  const trip = await one(pool, 'SELECT id FROM trips WHERE vehicle_id = ? AND trip_date = ?', [req.user!.vehicleId, todayStr()]);
  const r = await exec(pool, 'INSERT INTO shifts (user_id, trip_id, started_at) VALUES (?,?,UTC_TIMESTAMP())', [req.user!.id, trip?.id ?? null]);
  res.status(201).json(await one(pool, 'SELECT id, trip_id AS tripId, started_at AS startedAt FROM shifts WHERE id = ?', [r.insertId]));
});

// Batched points; INSERT IGNORE + unique(shift, time) makes retries harmless.
shifts.post('/:id/points', requireRole('cashier'), async (req, res) => {
  const b = z
    .object({
      points: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().optional(), recordedAt: z.string().datetime() })).min(1).max(500),
    })
    .parse(req.body);
  const s = await one(pool, 'SELECT id FROM shifts WHERE id = ? AND user_id = ?', [idParam(req), req.user!.id]);
  if (!s) throw new HttpError(404, 'Shift not found');
  await pool.query('INSERT IGNORE INTO location_points (shift_id, lat, lng, accuracy_m, recorded_at) VALUES ?', [
    b.points.map((p) => [s.id, p.lat, p.lng, p.accuracy == null ? null : Math.round(p.accuracy), new Date(p.recordedAt)]),
  ]);
  res.json({ ok: true, stored: b.points.length });
});

shifts.post('/:id/end', requireRole('cashier'), async (req, res) => {
  const r = await exec(pool, 'UPDATE shifts SET ended_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND ended_at IS NULL', [idParam(req), req.user!.id]);
  if (!r.affectedRows) throw new HttpError(404, 'No open shift with that id');
  res.json({ ok: true });
});

// Route trail for a trip (agent of that vehicle, or management)
shifts.get('/route', requireRole('agent', 'management'), async (req, res) => {
  const trip = await loadTrip(qTripId(req), req.user!);
  const list = await rows(
    pool,
    'SELECT s.id, u.name AS cashier, s.started_at AS startedAt, s.ended_at AS endedAt FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.trip_id = ? ORDER BY s.id',
    [trip.id],
  );
  for (const s of list)
    s.points = await rows(pool, 'SELECT lat, lng, recorded_at AS at FROM location_points WHERE shift_id = ? ORDER BY recorded_at', [s.id]);
  res.json({ shifts: list });
});
