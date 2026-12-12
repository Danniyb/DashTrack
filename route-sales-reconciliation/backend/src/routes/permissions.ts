import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireRole } from '../auth';
import { exec, one, pool, rows, tx } from '../db';
import { HttpError, idParam } from '../http';
import { PERMISSIONS } from '../services/permissions';

export const permissions = Router();

permissions.get('/', requireRole('management'), async (_req, res) => {
  const agents = await rows(pool, "SELECT id, name FROM users WHERE role = 'agent' AND active = 1 ORDER BY name");
  const grants = await rows(pool, 'SELECT user_id AS userId, permission FROM agent_permissions');
  res.json({
    available: PERMISSIONS,
    agents: agents.map((a) => ({ ...a, granted: grants.filter((g) => g.userId === a.id).map((g) => g.permission) })),
  });
});

permissions.put('/:userId', requireRole('management'), async (req, res) => {
  const userId = idParam(req, 'userId');
  const b = z.object({ permission: z.enum(PERMISSIONS.map((p) => p.key) as [string, ...string[]]), granted: z.boolean() }).parse(req.body);
  if (!(await one(pool, "SELECT id FROM users WHERE id = ? AND role = 'agent'", [userId]))) throw new HttpError(404, 'Agent not found');
  await tx(async (c) => {
    if (b.granted) await exec(c, 'INSERT IGNORE INTO agent_permissions (user_id, permission, granted_by) VALUES (?,?,?)', [userId, b.permission, req.user!.id]);
    else await exec(c, 'DELETE FROM agent_permissions WHERE user_id = ? AND permission = ?', [userId, b.permission]);
    await audit(c, req.user!.id, b.granted ? 'permission.grant' : 'permission.revoke', 'user', userId, { permission: b.permission });
  });
  res.json({ ok: true });
});
