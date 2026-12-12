import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { clearSessionCookie, issueToken, requireAuth, setSessionCookie } from '../auth';
import { exec, one, pool } from '../db';
import { HttpError } from '../http';
import { config } from '../config';
import { rateLimit } from '../middleware';
import { permsFor } from '../services/permissions';

export const authRoutes = Router();

// Basic brute-force protection: 10 failed attempts per key per 15 minutes (in memory).
const attempts = new Map<string, { n: number; reset: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const locked = (key: string) => {
  const a = attempts.get(key);
  return !!a && a.reset > Date.now() && a.n >= 10;
};
const failed = (key: string) => {
  const a = attempts.get(key);
  attempts.set(key, a && a.reset > Date.now() ? { ...a, n: a.n + 1 } : { n: 1, reset: Date.now() + WINDOW_MS });
};

// Scripts/tests may ask for the token in the body; browsers never see it (httpOnly cookie only).
const wantsToken = (req: { headers: Record<string, any> }) => req.headers['x-return-token'] === '1';

// Per-IP rate limit on top of the per-username lockout (FR-04), so one client can't spray many usernames.
const loginLimiter = rateLimit({ ...config.loginRateLimit, key: (req) => `login|${req.ip}`, message: 'Too many sign-in attempts from this device. Wait a minute and try again.' });

authRoutes.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }).parse(req.body);
  const key = `${req.ip}|${username.toLowerCase()}`;
  if (locked(key)) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  const u = await one(
    pool,
    'SELECT id, name, role, vehicle_id AS vehicleId, password_hash AS hash, token_version AS tv, must_change_password AS must FROM users WHERE username = ? AND active = 1',
    [username],
  );
  if (!u || !(await bcrypt.compare(password, u.hash))) {
    failed(key);
    throw new HttpError(401, 'Wrong username or password');
  }
  attempts.delete(key);
  const user = { id: u.id, name: u.name, role: u.role, vehicleId: u.vehicleId, mustChangePassword: !!u.must };
  const token = issueToken(u.id, u.tv);
  setSessionCookie(req, res, token);
  res.json({ user: { ...user, permissions: user.mustChangePassword ? [] : await permsFor(user) }, ...(wantsToken(req) ? { token } : {}) });
});

authRoutes.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (req, res) =>
  res.json({ ...req.user, permissions: req.user!.mustChangePassword ? [] : await permsFor(req.user!) }),
);

// Changing the password ends every OTHER session (token_version bump) and keeps this one signed in.
authRoutes.post('/password', requireAuth, async (req, res) => {
  const b = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8, 'New password must be at least 8 characters').max(100) }).parse(req.body);
  const id = req.user!.id;
  const key = `pw|${id}`;
  if (locked(key)) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  const row = await one(pool, 'SELECT password_hash AS hash, username, token_version AS tv FROM users WHERE id = ?', [id]);
  if (!row || !(await bcrypt.compare(b.currentPassword, row.hash))) {
    failed(key);
    throw new HttpError(400, 'Your current password is wrong');
  }
  if (b.newPassword === b.currentPassword) throw new HttpError(400, 'The new password must be different from the current one');
  if (b.newPassword.toLowerCase().includes(row.username.toLowerCase())) throw new HttpError(400, 'The new password must not contain your username');
  const tv = row.tv + 1;
  await exec(pool, 'UPDATE users SET password_hash = ?, token_version = ?, must_change_password = 0 WHERE id = ?', [await bcrypt.hash(b.newPassword, 10), tv, id]);
  await audit(pool, id, 'password.change', 'user', id);
  attempts.delete(key);
  const token = issueToken(id, tv);
  setSessionCookie(req, res, token);
  res.json({ ok: true, ...(wantsToken(req) ? { token } : {}) });
});
