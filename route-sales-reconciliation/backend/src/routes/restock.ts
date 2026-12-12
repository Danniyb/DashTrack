import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, idParam, page, setTotal } from '../http';

export const restock = Router();
export const stock = Router();

const event = (c: any, requestId: number, status: string, userId: number) =>
  exec(c, 'INSERT INTO restock_events (request_id, status, user_id) VALUES (?,?,?)', [requestId, status, userId]);

async function getRequest(id: number) {
  const r = await one(pool, 'SELECT id, status FROM restock_requests WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Restock request not found');
  return r as { id: number; status: string };
}

stock.get('/', requireRole('warehouse', 'agent', 'management'), async (_req, res) => {
  res.json(await rows(pool, `SELECT b.id AS beerTypeId, b.name, b.active = 1 AS active, COALESCE(w.dozens,0) AS dozens
    FROM beer_types b LEFT JOIN warehouse_stock w ON w.beer_type_id = b.id ORDER BY b.name`));
});

restock.get('/', requireRole('warehouse', 'agent', 'management'), async (req, res) => {
  const pg = page(req, 30);
  setTotal(res, Number((await one(pool, 'SELECT COUNT(*) AS n FROM restock_requests'))!.n));
  const list = await rows(pool, `SELECT id, status, note, receive_note AS receiveNote, created_at AS createdAt FROM restock_requests ORDER BY id DESC${pg.sql}`);
  for (const r of list) {
    r.items = await rows(
      pool,
      `SELECT i.beer_type_id AS beerTypeId, b.name, i.ordered_dozens AS ordered, i.received_dozens AS received
       FROM restock_items i JOIN beer_types b ON b.id = i.beer_type_id WHERE i.request_id = ? ORDER BY b.name`,
      [r.id],
    );
    r.events = await rows(
      pool,
      'SELECT e.status, u.name AS userName, e.created_at AS at FROM restock_events e JOIN users u ON u.id = e.user_id WHERE e.request_id = ? ORDER BY e.id',
      [r.id],
    );
  }
  res.json(list);
});

// Warehouse: bulk "need a truck" demand, no quantities
restock.post('/', requireRole('warehouse'), async (req, res) => {
  const { note } = z.object({ note: z.string().max(255).optional() }).parse(req.body);
  const id = await tx(async (c) => {
    const r = await exec(c, 'INSERT INTO restock_requests (note, created_by) VALUES (?,?)', [note ?? null, req.user!.id]);
    await event(c, r.insertId, 'requested', req.user!.id);
    return r.insertId;
  });
  res.status(201).json({ id });
});

const step = (path: string, role: 'agent' | 'management', from: string, to: string) =>
  restock.post(`/:id/${path}`, requireRole(role), async (req, res) => {
    const r = await getRequest(idParam(req));
    if (r.status !== from) throw new HttpError(409, `Request is "${r.status}", expected "${from}"`);
    await tx(async (c) => {
      await exec(c, 'UPDATE restock_requests SET status = ? WHERE id = ?', [to, r.id]);
      await event(c, r.id, to, req.user!.id);
    });
    res.json({ ok: true });
  });
step('forward', 'agent', 'requested', 'forwarded');
step('transit', 'management', 'ordered', 'in_transit');

// Management: purchase quantities per beer type
restock.post('/:id/order', requireRole('management'), async (req, res) => {
  const b = z.object({ items: z.array(z.object({ beerTypeId: z.number().int(), orderedDozens: z.number().int().min(1) })).min(1) }).parse(req.body);
  const r = await getRequest(idParam(req));
  if (r.status !== 'forwarded') throw new HttpError(409, `Request is "${r.status}", expected "forwarded"`);
  await tx(async (c) => {
    for (const i of b.items)
      await exec(c, 'INSERT INTO restock_items (request_id, beer_type_id, ordered_dozens) VALUES (?,?,?) ON DUPLICATE KEY UPDATE ordered_dozens = VALUES(ordered_dozens)', [r.id, i.beerTypeId, i.orderedDozens]);
    await exec(c, "UPDATE restock_requests SET status = 'ordered' WHERE id = ?", [r.id]);
    await event(c, r.id, 'ordered', req.user!.id);
  });
  res.json({ ok: true });
});

// Warehouse: actual received. Stock always updates to what really arrived; mismatch is flagged, never blocking.
restock.post('/:id/receive', requireRole('warehouse'), async (req, res) => {
  const b = z.object({ items: z.array(z.object({ beerTypeId: z.number().int(), receivedDozens: z.number().int().min(0) })).min(1), note: z.string().max(255).optional() }).parse(req.body);
  const r = await getRequest(idParam(req));
  if (r.status !== 'in_transit' && r.status !== 'ordered') throw new HttpError(409, `Request is "${r.status}", not awaiting delivery`);
  let mismatch = false;
  await tx(async (c) => {
    const ordered = await rows(c, 'SELECT beer_type_id AS beerTypeId, ordered_dozens AS n FROM restock_items WHERE request_id = ?', [r.id]);
    for (const i of b.items) {
      if ((ordered.find((o) => o.beerTypeId === i.beerTypeId)?.n ?? 0) !== i.receivedDozens) mismatch = true;
      await exec(c, 'INSERT INTO restock_items (request_id, beer_type_id, ordered_dozens, received_dozens) VALUES (?,?,0,?) ON DUPLICATE KEY UPDATE received_dozens = VALUES(received_dozens)', [r.id, i.beerTypeId, i.receivedDozens]);
      await exec(c, 'INSERT INTO warehouse_stock (beer_type_id, dozens) VALUES (?,?) ON DUPLICATE KEY UPDATE dozens = dozens + VALUES(dozens)', [i.beerTypeId, i.receivedDozens]);
    }
    if (ordered.some((o) => !b.items.find((i) => i.beerTypeId === o.beerTypeId))) mismatch = true; // an ordered beer wasn't reported
    const status = mismatch ? 'received_discrepancy' : 'received_confirmed';
    await exec(c, 'UPDATE restock_requests SET status = ?, receive_note = ? WHERE id = ?', [status, b.note ?? null, r.id]);
    await event(c, r.id, status, req.user!.id);
  });
  res.json({ ok: true, status: mismatch ? 'received_discrepancy' : 'received_confirmed' });
});
