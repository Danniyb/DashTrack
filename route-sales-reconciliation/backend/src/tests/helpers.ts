import mysql from 'mysql2/promise';
import { AddressInfo } from 'net';
import { app } from '../app';
import { config, todayStr } from '../config';
import { pool } from '../db';
import { seedDemo } from '../scripts/seed';

export const today = todayStr();
export const H = 3600e3;
export const iso = (t: number) => new Date(t).toISOString();

/** Wipes and reseeds the TEST database. Refuses to touch any DB whose name doesn't end in _test. */
export async function resetDb() {
  if (!config.db.database.endsWith('_test')) throw new Error(`Refusing to reset "${config.db.database}": test DB name must end in _test`);
  const c = await mysql.createConnection({ ...config.db, multipleStatements: true });
  const [tables] = (await c.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()')) as any;
  await c.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const { t } of tables) if (t !== 'schema_migrations') await c.query(`TRUNCATE TABLE \`${t}\``);
  await c.query('SET FOREIGN_KEY_CHECKS = 1');
  await seedDemo(c);
  await c.end();
}

export async function start() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any, headers: r.headers };
  };
  // The API only puts the token in the body when asked (browsers get an httpOnly cookie instead).
  const login = async (username: string, password = 'password123') => {
    const r = await call(null, 'POST', '/auth/login', { username, password }, { 'x-return-token': '1' });
    return { token: r.body?.token as string, id: r.body?.user?.id as number, status: r.status, body: r.body };
  };
  const stop = async () => { await new Promise((r) => server.close(r)); await pool.end(); };
  return { call, login, stop, base };
}
