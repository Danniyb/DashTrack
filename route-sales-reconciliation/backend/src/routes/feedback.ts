import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, page, qText, setTotal } from '../http';
import { findOrCreateCustomer } from '../services/customers';

/** Customer feedback recorded by the FSR after a visit (FR-45..FR-49). No replies: agent or management only mark it handled. */
export const feedback = Router();

export const FEEDBACK_TYPES = ['stock_out', 'price', 'quality', 'service', 'other'] as const;

const SELECT = `SELECT f.id, c.name AS customerName, f.type, f.comment, f.status, f.recorded_at AS recordedAt, f.synced_at AS syncedAt,
    cb.name AS recordedBy, hb.name AS handledBy, f.handled_at AS handledAt
  FROM feedback f JOIN customers c ON c.id = f.customer_id JOIN users cb ON cb.id = f.created_by LEFT JOIN users hb ON hb.id = f.handled_by`;

// FR-45/FR-46: idempotent on the device-generated id, so an entry sent twice after being offline is stored once (NFR-06).
feedback.post('/', requireRole('fsr'), async (req, res) => {
  const b = z
    .object({
      id: z.string().uuid(),
      customerName: z.string().trim().min(1, 'Enter the customer name').max(160),
      type: z.enum(FEEDBACK_TYPES),
      comment: z.string().trim().min(1, 'Enter a comment').max(1000),
      recordedAt: z.string().datetime(),
    })
    .parse(req.body);
  const recordedAt = new Date(b.recordedAt);
  if (recordedAt.getTime() > Date.now() + 5 * 60e3) throw new HttpError(400, 'The feedback time is in the future. Check the phone clock.', 'VALIDATION_ERROR');
  if (await one(pool, 'SELECT id FROM feedback WHERE id = ?', [b.id])) return res.json({ id: b.id, duplicate: true });
  try {
    await tx(async (c) => {
      const customerId = await findOrCreateCustomer(c, b.customerName, req.user!.id);
      await exec(c, 'INSERT INTO feedback (id, customer_id, type, comment, recorded_at, created_by) VALUES (?,?,?,?,?,?)', [
        b.id, customerId, b.type, b.comment, recordedAt, req.user!.id,
      ]);
    });
  } catch (e: any) {
    if (e.code === 'ER_DUP_ENTRY' && (await one(pool, 'SELECT id FROM feedback WHERE id = ?', [b.id]))) return res.json({ id: b.id, duplicate: true });
    throw e;
  }
  res.status(201).json({ id: b.id });
});

// FR-47 (FSR: own feedback with its status) and FR-48 (agent and management: all feedback).
feedback.get('/', requireRole('fsr', 'agent', 'management'), async (req, res) => {
  const f = z
    .object({ status: z.enum(['new', 'handled']).optional(), type: z.enum(FEEDBACK_TYPES).optional() })
    .parse({ status: req.query.status || undefined, type: req.query.type || undefined });
  const q = qText(req);
  const pg = page(req, 50);
  const where: string[] = [];
  const params: unknown[] = [];
  if (req.user!.role === 'fsr') { where.push('f.created_by = ?'); params.push(req.user!.id); }
  if (f.status) { where.push('f.status = ?'); params.push(f.status); }
  if (f.type) { where.push('f.type = ?'); params.push(f.type); }
  if (q) { where.push('(c.name LIKE ? OR f.comment LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = await one(pool, `SELECT COUNT(*) AS n FROM feedback f JOIN customers c ON c.id = f.customer_id${w}`, params);
  const counts = await one(pool, `SELECT COALESCE(SUM(f.status = 'new'),0) AS newCount FROM feedback f${req.user!.role === 'fsr' ? ' WHERE f.created_by = ?' : ''}`, req.user!.role === 'fsr' ? [req.user!.id] : []);
  res.setHeader('X-New-Count', String(Number(counts!.newCount)));
  setTotal(res, Number(total!.n)).json(await rows(pool, `${SELECT}${w} ORDER BY f.status = 'new' DESC, f.recorded_at DESC${pg.sql}`, params));
});

// FR-49: mark handled, recording who and when. Marking twice keeps the first record.
feedback.post('/:id/handled', requireRole('agent', 'management'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await tx(async (c) => {
    const f = await one(c, 'SELECT id, status FROM feedback WHERE id = ? FOR UPDATE', [id]);
    if (!f) throw new HttpError(404, 'Feedback not found');
    if (f.status === 'handled') return;
    await exec(c, "UPDATE feedback SET status = 'handled', handled_by = ?, handled_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, id]);
    await audit(c, req.user!.id, 'feedback.handle', 'feedback', id);
  });
  res.json(await one(pool, `${SELECT} WHERE f.id = ?`, [id]));
});
