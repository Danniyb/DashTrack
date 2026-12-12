import mysql from 'mysql2/promise';
import { config } from '../config';
import { migrate } from '../migrations';
import { resetDb } from '../tests/helpers';

/** npm run db:reset-test: migrate, wipe and reseed the TEST database (used before the browser pass). */
(async () => {
  const c = await mysql.createConnection({ ...config.db, multipleStatements: true });
  await migrate(c, () => undefined);
  await c.end();
  await resetDb(); // refuses any database whose name does not end in _test
  console.log(`Reset ${config.db.database} with demo data.`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
