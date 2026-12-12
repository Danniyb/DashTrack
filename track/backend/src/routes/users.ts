import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError } from '../http';

export const users = Router();
users.use(requireRole('management'));

users.get('/', async (_req, res) => {
  res.json(
    await rows(
      pool,
      `SELECT u.id, u.name, u.username, u.role, v.plate AS vehicle, u.active = 1 AS active, u.must_change_password = 1 AS mustChangePassword
       FROM users u LEFT JOIN vehicles v ON v.id = u.vehicle_id ORDER BY u.active DESC, u.role, u.name`,
    ),
  );
});

async function target(id: number, actorId: number, allowSelf = false) {
  const u = await one(pool, 'SELECT id, username FROM users WHERE id = ?', [id]);
  if (!u) throw new HttpError(404, 'User not found');
  if (!allowSelf && id === actorId) throw new HttpError(400, "You can't do that to your own account");
  return u as { id: number; username: string };
}

// Deactivate (or reactivate). Deactivating also ends all their sessions immediately; nothing is deleted.
users.post('/:id/active', async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const u = await target(Number(req.params.id), req.user!.id);
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET active = ?, token_version = token_version + 1 WHERE id = ?', [active ? 1 : 0, u.id]);
    await audit(c, req.user!.id, active ? 'user.activate' : 'user.deactivate', 'user', u.id, { username: u.username });
  });
  res.json({ ok: true });
});

// Sign the user out everywhere (lost phone, suspected misuse). They can log in again with their password.
users.post('/:id/revoke', async (req, res) => {
  const u = await target(Number(req.params.id), req.user!.id, true);
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET token_version = token_version + 1 WHERE id = ?', [u.id]);
    await audit(c, req.user!.id, 'user.revoke_sessions', 'user', u.id, { username: u.username });
  });
  res.json({ ok: true });
});

// Forgotten password: issue a one-time temporary one (shown once, must be changed at next login).
users.post('/:id/reset-password', async (req, res) => {
  const u = await target(Number(req.params.id), req.user!.id);
  const temp = crypto.randomBytes(9).toString('base64url');
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET password_hash = ?, must_change_password = 1, token_version = token_version + 1 WHERE id = ?', [await bcrypt.hash(temp, 10), u.id]);
    await audit(c, req.user!.id, 'user.reset_password', 'user', u.id, { username: u.username });
  });
  res.json({ username: u.username, tempPassword: temp });
});
