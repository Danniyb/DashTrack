import mysql from 'mysql2/promise';
import { config } from '../config';
import { migrate } from '../migrations';

/** npm run db:migrate: applies every pending migration (safe to run any number of times). */
(async () => {
  const c = await mysql.createConnection({ ...config.db, multipleStatements: true });
  try {
    await migrate(c);
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e); process.exit(1); });
