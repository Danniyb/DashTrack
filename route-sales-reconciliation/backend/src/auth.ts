import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config';
import { one, pool } from './db';
import { HttpError } from './http';
import { permsFor } from './services/permissions';

export type Role = 'warehouse' | 'cashier' | 'agent' | 'management' | 'fsr' | 'admin';
export const ROLES: Role[] = ['cashier', 'warehouse', 'agent', 'management', 'fsr', 'admin'];
export interface AuthUser {
  id: number;
  name: string;
  role: Role;
  vehicleId: number | null;
  mustChangePassword: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// ---- Session token: httpOnly cookie (browser) or Bearer header (scripts/tests) ----------------
const COOKIE = 'rs_session';
const SESSION_MS = 12 * 3600 * 1000;

/** `tv` must match users.token_version, so bumping it ends every session of that user at once. */
export const issueToken = (id: number, tv: number) => jwt.sign({ id, tv }, config.jwtSecret, { expiresIn: '12h' });

const readCookie = (req: Request, name: string) => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
};
const hostOf = (origin: string) => { try { return new URL(origin).host; } catch { return ''; } };

export const setSessionCookie = (req: Request, res: Response, token: string) =>
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_MS, path: '/' });
export const clearSessionCookie = (res: Response) => res.clearCookie(COOKIE, { path: '/' });

/**
 * Authenticates every request against the DATABASE, not just the token: a deactivated user, a changed
 * role/vehicle, a password change or a "revoke sessions" takes effect on the very next request.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  const viaCookie = !h?.startsWith('Bearer ');
  const token = viaCookie ? readCookie(req, COOKIE) : h!.slice(7);
  if (!token) throw new HttpError(401, 'Not signed in');
  let p: { id: number; tv: number };
  try {
    p = jwt.verify(token, config.jwtSecret) as any;
  } catch {
    throw new HttpError(401, 'Session expired, sign in again');
  }
  // CSRF defence in depth (cookie is also SameSite=Strict): refuse state-changing calls from another origin.
  if (viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && hostOf(origin) !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked');
  }
  const u = await one(
    pool,
    'SELECT id, name, role, vehicle_id AS vehicleId, active, token_version AS tv, must_change_password AS must FROM users WHERE id = ?',
    [p.id],
  );
  if (!u || !u.active || u.tv !== p.tv) throw new HttpError(401, 'Session ended, sign in again');
  req.user = { id: u.id, name: u.name, role: u.role, vehicleId: u.vehicleId, mustChangePassword: !!u.must };
  next();
}

/** After an admin reset or a generated password, nothing but changing the password is allowed. */
export function blockIfPasswordChangeRequired(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.mustChangePassword) throw new HttpError(403, 'You must choose a new password first', 'PASSWORD_CHANGE_REQUIRED');
  next();
}

/** Role guard — enforced on the backend for every privileged route. */
export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) throw new HttpError(403, 'Not allowed for your role');
    next();
  };

/** Per-privilege guard: management always passes; agents need an explicit grant (checked on every request). */
export const requirePermission = (perm: string) => async (req: Request, _res: Response, next: NextFunction) => {
  const u = req.user;
  if (u && (await permsFor(u)).includes(perm)) return next();
  throw new HttpError(403, `You don't have the "${perm}" permission. Ask management to grant it.`);
};
