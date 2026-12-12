import { Router } from 'express';
import { requireRole } from '../auth';
import { config } from '../config';
import { one, pool, rows } from '../db';

/**
 * System information for the System Admin: versions, configuration (read-only, set in the server
 * configuration as FR-19 requires), applied migrations and account counts. No financial data.
 */
export const system = Router();

system.get('/', requireRole('admin'), async (_req, res) => {
  const migrations = await rows(pool, 'SELECT id, description, applied_at AS appliedAt FROM schema_migrations ORDER BY id');
  const roles = await rows(pool, 'SELECT role, SUM(active = 1) AS active, SUM(active = 0) AS inactive FROM users GROUP BY role ORDER BY role');
  const vehicles = await one(pool, 'SELECT SUM(active = 1) AS active, SUM(active = 0) AS inactive FROM vehicles');
  const db = await one(pool, 'SELECT VERSION() AS version');
  res.json({
    appVersion: process.env.npm_package_version ?? '1.0.0',
    environment: config.env,
    nodeVersion: process.version,
    databaseVersion: db?.version,
    settings: { timezone: config.timezone, expenseFlagThreshold: config.expenseFlagThreshold, sessionHours: 12, loginLockout: '10 failed attempts per 15 minutes', loginRateLimit: `${config.loginRateLimit.max} per ${config.loginRateLimit.windowMs / 1000}s per device` },
    migrations,
    accounts: roles.map((r) => ({ role: r.role, active: Number(r.active), inactive: Number(r.inactive) })),
    vehicles: { active: Number(vehicles?.active ?? 0), inactive: Number(vehicles?.inactive ?? 0) },
  });
});
