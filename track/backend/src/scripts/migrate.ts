import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { config } from '../config';

(async () => {
  const c = await mysql.createConnection({ ...config.db, multipleStatements: true });
  await c.query(fs.readFileSync(path.join(__dirname, '../../sql/schema.sql'), 'utf8'));
  // Upgrade databases created before these columns existed (portable across MySQL and MariaDB).
  const ensureColumn = async (table: string, col: string, ddl: string) => {
    const [r] = (await c.query('SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, col])) as any;
    if (!r.length) await c.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  };
  await ensureColumn('sales', 'promotion_id', 'INT UNSIGNED NULL');
  await ensureColumn('customers', 'merged_into_id', 'INT UNSIGNED NULL');
  await ensureColumn('users', 'token_version', 'INT NOT NULL DEFAULT 0');
  await ensureColumn('users', 'must_change_password', 'TINYINT(1) NOT NULL DEFAULT 0');
  await c.end();
  console.log('Schema applied.');
})().catch((e) => { console.error(e); process.exit(1); });
