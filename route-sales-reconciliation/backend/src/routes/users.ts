import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { AuthUser, requireRole } from '../auth';
import { permsFor } from '../services/permissions';
import { exec, one, pool, Q, rows, tx } from '../db';
import { HttpError, idParam, page } from '../http';

export const users = Router();

// Agents reach these routes only with the "employee.add" privilege (checked before anything else, on every request).
const agentNeedsEmployeeAdd = async (req: any, _res: any, next: any) => {
  if (req.user?.role === 'agent' && !(await permsFor(req.user)).includes('employee.add'))
    throw new HttpError(403, "You don't have permission to manage employees. Ask management.");
  next();
};
users.use(requireRole('management', 'admin', 'agent'), agentNeedsEmployeeAdd);

/** BR-15: Dashen Brewery Company employs one FSR for the distributor company, so only one FSR account may be active. */
async function assertNoOtherFsr(q: Q, exceptId: number) {
  const other = await one(q, "SELECT name FROM users WHERE role = 'fsr' AND active = 1 AND id <> ?", [exceptId]);
  if (other) throw new HttpError(409, `There is already an active FSR (${other.name}). Deactivate that account first.`);
}

users.get('/', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const actor = req.user!;
  if (actor.role === 'agent') {
    if (!(await permsFor(actor)).includes('employee.add')) {
      throw new HttpError(403, "You don't have permission to manage employees");
    }
    return res.json(
      await rows(
        pool,
        `SELECT u.id, u.name, u.username, u.role, v.plate AS vehicle, u.active = 1 AS active, u.must_change_password = 1 AS mustChangePassword
         FROM users u
         LEFT JOIN vehicles v ON v.id = u.vehicle_id
         WHERE u.role = 'warehouse' OR (u.role = 'cashier' AND v.agent_id = ?)
         ORDER BY u.active DESC, u.role, u.name`,
        [actor.id],
      ),
    );
  }
  res.json(
    await rows(
      pool,
      `SELECT u.id, u.name, u.username, u.role, u.vehicle_id AS vehicleId, v.plate AS vehicle, u.active = 1 AS active, u.must_change_password = 1 AS mustChangePassword
       FROM users u LEFT JOIN vehicles v ON v.id = u.vehicle_id ORDER BY u.active DESC, u.role, u.name${page(req, 200).sql}`,
    ),
  );
});

async function target(id: number, actor: AuthUser, allowSelf = false) {
  const u = await one(
    pool,
    `SELECT u.id, u.username, u.role, u.vehicle_id AS vehicleId, v.agent_id AS agentId
     FROM users u
     LEFT JOIN vehicles v ON v.id = u.vehicle_id
     WHERE u.id = ?`,
    [id],
  );
  if (!u) throw new HttpError(404, 'User not found');
  if (id === actor.id) {
    if (!allowSelf) throw new HttpError(400, "You can't do that to your own account");
    return u as { id: number; username: string; role: string; vehicleId: number | null; agentId: number | null };
  }
  if (actor.role === 'agent') {
    if (!(await permsFor(actor)).includes('employee.add')) {
      throw new HttpError(403, "You don't have permission to manage employees. Ask management.");
    }
    if (u.role === 'agent' || u.role === 'management') {
      throw new HttpError(403, 'You cannot manage other agents or management accounts');
    }
    if (u.role === 'cashier') {
      if (!u.vehicleId || u.agentId !== actor.id) {
        throw new HttpError(403, 'You can only manage cashiers on vehicles you supervise');
      }
    }
  }
  return u as { id: number; username: string; role: string; vehicleId: number | null; agentId: number | null };
}

// Deactivate (or reactivate). Deactivating also ends all their sessions immediately; nothing is deleted.
users.post('/:id/active', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const u = await target(idParam(req), req.user!);
  if (active && u.role === 'fsr') await assertNoOtherFsr(pool, u.id);
  if (active && u.role === 'cashier' && u.vehicleId) {
    const other = await one(pool, "SELECT name FROM users WHERE role = 'cashier' AND active = 1 AND vehicle_id = ? AND id <> ?", [u.vehicleId, u.id]);
    if (other) throw new HttpError(409, `That vehicle already has an active cashier (${other.name}). Deactivate them first.`);
  }
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET active = ?, token_version = token_version + 1 WHERE id = ?', [active ? 1 : 0, u.id]);
    await audit(c, req.user!.id, active ? 'user.activate' : 'user.deactivate', 'user', u.id, { username: u.username });
  });
  res.json({ ok: true });
});

// Sign the user out everywhere (lost phone, suspected misuse). They can log in again with their password.
users.post('/:id/revoke', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const u = await target(idParam(req), req.user!, true);
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET token_version = token_version + 1 WHERE id = ?', [u.id]);
    await audit(c, req.user!.id, 'user.revoke_sessions', 'user', u.id, { username: u.username });
  });
  res.json({ ok: true });
});

// Forgotten password: issue a one-time temporary one (shown once, must be changed at next login).
users.post('/:id/reset-password', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const u = await target(idParam(req), req.user!);
  const temp = crypto.randomBytes(9).toString('base64url');
  await tx(async (c) => {
    await exec(c, 'UPDATE users SET password_hash = ?, must_change_password = 1, token_version = token_version + 1 WHERE id = ?', [await bcrypt.hash(temp, 10), u.id]);
    await audit(c, req.user!.id, 'user.reset_password', 'user', u.id, { username: u.username });
  });
  res.json({ username: u.username, tempPassword: temp });
});

// ---- Add an employee ---------------------------------------------------------------------------
// Management: any role. Agent: only cashiers and warehouse staff, only with the "employee.add" permission,
// and cashiers only onto vehicles they supervise. Nobody can create an account more powerful than the
// role the server allows them, whatever the request says. One active cashier per vehicle.
users.post('/', requireRole('management', 'admin', 'agent'), async (req, res) => {
  const b = z
    .object({
      name: z.string().trim().min(2).max(120),
      username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,29}$/, 'Username: 3-30 letters, digits, dot, dash or underscore'),
      role: z.enum(['cashier', 'warehouse', 'agent', 'management', 'fsr', 'admin']),
      vehicleId: z.number().int().positive().optional(),
    })
    .parse(req.body);
  const actor = req.user!;
  if (actor.role === 'agent') {
    if (!(await permsFor(actor)).includes('employee.add')) throw new HttpError(403, "You don't have permission to add employees. Ask management.");
    if (b.role !== 'cashier' && b.role !== 'warehouse') throw new HttpError(403, 'Agents can only add cashiers and warehouse staff');
  }
  if (b.role === 'cashier' && !b.vehicleId) throw new HttpError(400, 'A cashier needs a vehicle');
  if (b.role !== 'cashier' && b.vehicleId) throw new HttpError(400, 'Only cashiers are assigned a vehicle');

  const temp = crypto.randomBytes(9).toString('base64url');
  const hash = await bcrypt.hash(temp, 10);
  const created = await tx(async (c) => {
    let plate: string | null = null;
    if (b.role === 'cashier') {
      const v = await one(c, 'SELECT id, plate, active, agent_id AS agentId FROM vehicles WHERE id = ? FOR UPDATE', [b.vehicleId]);
      if (!v || !v.active) throw new HttpError(404, 'Vehicle not found or inactive');
      if (actor.role === 'agent' && v.agentId !== actor.id) throw new HttpError(403, 'You can only add cashiers to vehicles you supervise');
      const existing = await one(c, "SELECT name FROM users WHERE role = 'cashier' AND active = 1 AND vehicle_id = ?", [v.id]);
      if (existing) throw new HttpError(409, `${v.plate} already has an active cashier (${existing.name}). Deactivate them first.`);
      plate = v.plate;
    }
    if (b.role === 'fsr') await assertNoOtherFsr(c, 0);
    if (await one(c, 'SELECT id FROM users WHERE username = ?', [b.username])) throw new HttpError(409, `The username "${b.username}" is already taken`);
    const r = await exec(c, 'INSERT INTO users (name, username, password_hash, role, vehicle_id, must_change_password) VALUES (?,?,?,?,?,1)', [b.name, b.username, hash, b.role, b.vehicleId ?? null]);
    await audit(c, actor.id, 'user.create', 'user', r.insertId, { username: b.username, role: b.role, vehicle: plate, createdBy: actor.role });
    return { id: r.insertId, username: b.username, name: b.name, role: b.role };
  });
  res.status(201).json({ ...created, tempPassword: temp });
});

// Change a user's name, role or vehicle (management or System Admin). Changing the role or vehicle ends the
// user's sessions so the new access applies at once. Nothing is deleted; the audit log keeps the old values.
users.patch('/:id', requireRole('management', 'admin'), async (req, res) => {
  const id = idParam(req);
  const b = z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      role: z.enum(['cashier', 'warehouse', 'agent', 'management', 'fsr', 'admin']).optional(),
      vehicleId: z.number().int().positive().nullable().optional(),
    })
    .refine((x) => x.name !== undefined || x.role !== undefined || x.vehicleId !== undefined, 'Nothing to change')
    .parse(req.body);
  if (id === req.user!.id && b.role !== undefined) throw new HttpError(400, "You can't change your own role");
  await tx(async (c) => {
    const u = await one(c, 'SELECT id, username, name, role, vehicle_id AS vehicleId, active FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!u) throw new HttpError(404, 'User not found');
    const role = b.role ?? u.role;
    const vehicleId = b.vehicleId !== undefined ? b.vehicleId : role === 'cashier' ? u.vehicleId : null;
    if (role === 'cashier' && !vehicleId) throw new HttpError(400, 'A cashier needs a vehicle');
    if (role !== 'cashier' && vehicleId) throw new HttpError(400, 'Only cashiers are assigned a vehicle');
    if (role === 'cashier' && u.active) {
      const v = await one(c, 'SELECT id, plate, active FROM vehicles WHERE id = ? FOR UPDATE', [vehicleId]);
      if (!v || !v.active) throw new HttpError(404, 'Vehicle not found or inactive');
      const other = await one(c, "SELECT name FROM users WHERE role = 'cashier' AND active = 1 AND vehicle_id = ? AND id <> ?", [vehicleId, id]);
      if (other) throw new HttpError(409, `${v.plate} already has an active cashier (${other.name}). Deactivate them first.`);
    }
    if (role === 'fsr' && u.active) await assertNoOtherFsr(c, id);
    const accessChanged = role !== u.role || (vehicleId ?? null) !== (u.vehicleId ?? null);
    await exec(c, `UPDATE users SET name = ?, role = ?, vehicle_id = ?${accessChanged ? ', token_version = token_version + 1' : ''} WHERE id = ?`, [b.name ?? u.name, role, vehicleId ?? null, id]);
    if (role !== 'agent' && u.role === 'agent') await exec(c, 'DELETE FROM agent_permissions WHERE user_id = ?', [id]);
    await audit(c, req.user!.id, 'user.update', 'user', id, {
      username: u.username,
      before: { name: u.name, role: u.role, vehicleId: u.vehicleId },
      after: { name: b.name ?? u.name, role, vehicleId: vehicleId ?? null },
    });
  });
  res.json({ ok: true });
});
