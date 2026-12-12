import mysql, { ResultSetHeader } from 'mysql2/promise';
import { config } from './config';

export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true, // DECIMAL -> number
  dateStrings: ['DATE'], // DATE columns stay 'YYYY-MM-DD'
  timezone: 'Z',
});

export type Q = mysql.Pool | mysql.PoolConnection;

export async function rows<T = any>(q: Q, sql: string, params: any[] = []): Promise<T[]> {
  const [r] = await q.query(sql, params);
  return r as T[];
}
export async function one<T = any>(q: Q, sql: string, params: any[] = []): Promise<T | undefined> {
  return (await rows<T>(q, sql, params))[0];
}
export async function exec(q: Q, sql: string, params: any[] = []): Promise<ResultSetHeader> {
  const [r] = await q.query(sql, params);
  return r as ResultSetHeader;
}
export async function tx<T>(fn: (c: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
