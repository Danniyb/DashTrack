import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';

/**
 * Versioned, idempotent schema migrations (portable across MySQL 8 and MariaDB 10.6+).
 * Each migration runs once and is recorded in schema_migrations. Every step also checks the current
 * schema (information_schema) before changing it, so re-running on any database is always safe.
 */
type Conn = mysql.Connection;
export interface Migration { id: string; description: string; up: (c: Conn, log: (m: string) => void) => Promise<void> }

const exists = async (c: Conn, sql: string, params: unknown[]) => ((await c.query(sql, params)) as any)[0].length > 0;
export const hasColumn = (c: Conn, table: string, col: string) =>
  exists(c, 'SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, col]);
const hasIndex = (c: Conn, table: string, name: string) =>
  exists(c, 'SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?', [table, name]);
const hasFk = (c: Conn, table: string, col: string) =>
  exists(c, `SELECT 1 FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? AND referenced_table_name IS NOT NULL`, [table, col]);

export async function ensureColumn(c: Conn, table: string, col: string, ddl: string) {
  if (!(await hasColumn(c, table, col))) await c.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${ddl}`);
}
export async function ensureIndex(c: Conn, table: string, name: string, cols: string, unique = false) {
  if (!(await hasIndex(c, table, name))) await c.query(`ALTER TABLE \`${table}\` ADD ${unique ? 'UNIQUE ' : ''}INDEX \`${name}\` (${cols})`);
}
/** Adds a foreign key unless one exists. Orphan rows are reported instead of breaking the migration. */
export async function ensureFk(c: Conn, table: string, col: string, ref: string, log: (m: string) => void, refCol = 'id') {
  if (await hasFk(c, table, col)) return;
  const [[{ n }]] = (await c.query(
    `SELECT COUNT(*) AS n FROM \`${table}\` t LEFT JOIN \`${ref}\` r ON r.\`${refCol}\` = t.\`${col}\` WHERE t.\`${col}\` IS NOT NULL AND r.\`${refCol}\` IS NULL`,
  )) as any;
  if (Number(n) > 0) return log(`  ! skipped FK ${table}.${col} -> ${ref}.${refCol}: ${n} row(s) point to missing records`);
  await c.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`fk_${table}_${col}\` FOREIGN KEY (\`${col}\`) REFERENCES \`${ref}\`(\`${refCol}\`)`);
}
/** Replace an ENUM column's value list (only ever widened, so existing rows stay valid). */
export async function ensureEnum(c: Conn, table: string, col: string, values: string[], suffix = 'NOT NULL') {
  const [[r]] = (await c.query('SELECT column_type AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, col])) as any;
  const want = `enum(${values.map((v) => `'${v}'`).join(',')})`;
  if (r && String(r.t).toLowerCase() !== want) await c.query(`ALTER TABLE \`${table}\` MODIFY \`${col}\` ${want} ${suffix}`);
}

export const MIGRATIONS: Migration[] = [
  {
    id: '001_base_schema',
    description: 'All base tables (CREATE TABLE IF NOT EXISTS)',
    up: async (c) => {
      await c.query(fs.readFileSync(path.join(__dirname, '../sql/001_base_schema.sql'), 'utf8'));
    },
  },
  {
    id: '002_legacy_columns',
    description: 'Columns added during early development, for databases created before them',
    up: async (c) => {
      await ensureColumn(c, 'sales', 'promotion_id', 'INT UNSIGNED NULL');
      await ensureColumn(c, 'customers', 'merged_into_id', 'INT UNSIGNED NULL');
      await ensureColumn(c, 'vehicles', 'active', 'TINYINT(1) NOT NULL DEFAULT 1');
      await ensureColumn(c, 'users', 'token_version', 'INT NOT NULL DEFAULT 0');
      await ensureColumn(c, 'users', 'must_change_password', 'TINYINT(1) NOT NULL DEFAULT 0');
    },
  },
  {
    id: '003_integrity',
    description: 'Missing foreign keys and indexes for common filters',
    up: async (c, log) => {
      const fks: [string, string, string][] = [
        ['vehicles', 'agent_id', 'users'], ['customers', 'created_by', 'users'], ['customers', 'merged_into_id', 'customers'],
        ['trips', 'created_by', 'users'], ['trips', 'reconciled_by', 'users'], ['sales', 'created_by', 'users'],
        ['sales', 'promotion_id', 'promotions'], ['expenses', 'created_by', 'users'], ['expenses', 'verified_by', 'users'],
        ['settlements', 'submitted_by', 'users'], ['discrepancies', 'recorded_by', 'users'], ['discrepancies', 'beer_type_id', 'beer_types'],
        ['restock_requests', 'created_by', 'users'], ['restock_events', 'user_id', 'users'], ['audit_log', 'user_id', 'users'],
        ['agent_permissions', 'granted_by', 'users'], ['shifts', 'trip_id', 'trips'], ['promotions', 'created_by', 'users'],
      ];
      for (const [t, col, ref] of fks) await ensureFk(c, t, col, ref, log);
      await ensureIndex(c, 'trips', 'ix_trips_date_status', 'trip_date, status');
      await ensureIndex(c, 'trips', 'ix_trips_status', 'status');
      await ensureIndex(c, 'users', 'ix_users_role_active', 'role, active');
      await ensureIndex(c, 'expenses', 'ix_expenses_status', 'status');
      await ensureIndex(c, 'restock_requests', 'ix_restock_status', 'status');
      await ensureIndex(c, 'discrepancies', 'ix_discrepancies_created', 'created_at');
      await ensureIndex(c, 'customers', 'ix_customers_active_name', 'active, name');
    },
  },
  {
    id: '004_fsr_feedback_admin',
    description: 'FSR and System Admin roles, trip plan edit tracking, customer feedback table',
    up: async (c, log) => {
      await ensureEnum(c, 'users', 'role', ['warehouse', 'cashier', 'agent', 'management', 'fsr', 'admin']);
      // FR-08: who last changed a trip plan and when (the plan is locked once loading is recorded).
      await ensureColumn(c, 'trips', 'updated_by', 'INT UNSIGNED NULL');
      await ensureColumn(c, 'trips', 'updated_at', 'DATETIME NULL');
      await ensureFk(c, 'trips', 'updated_by', 'users', log);
      // FR-45..FR-49: customer feedback recorded by the FSR (id generated on the device => idempotent offline sync).
      await c.query(`CREATE TABLE IF NOT EXISTS feedback (
        id CHAR(36) PRIMARY KEY,
        customer_id INT UNSIGNED NOT NULL,
        type ENUM('stock_out','price','quality','service','other') NOT NULL,
        comment VARCHAR(1000) NOT NULL,
        status ENUM('new','handled') NOT NULL DEFAULT 'new',
        recorded_at DATETIME NOT NULL,
        created_by INT UNSIGNED NOT NULL,
        synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        handled_by INT UNSIGNED NULL,
        handled_at DATETIME NULL,
        INDEX ix_feedback_status_time (status, recorded_at),
        INDEX ix_feedback_customer (customer_id),
        CONSTRAINT fk_feedback_customer_id FOREIGN KEY (customer_id) REFERENCES customers(id),
        CONSTRAINT fk_feedback_created_by FOREIGN KEY (created_by) REFERENCES users(id),
        CONSTRAINT fk_feedback_handled_by FOREIGN KEY (handled_by) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    },
  },
];

export async function migrate(c: Conn, log: (m: string) => void = console.log) {
  await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id VARCHAR(64) PRIMARY KEY,
    description VARCHAR(255) NOT NULL,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const done = new Set(((await c.query('SELECT id FROM schema_migrations')) as any)[0].map((r: any) => r.id));
  let applied = 0;
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    log(`Applying ${m.id}: ${m.description}`);
    await m.up(c, log);
    await c.query('INSERT INTO schema_migrations (id, description) VALUES (?,?)', [m.id, m.description]);
    applied++;
  }
  log(applied ? `Schema up to date (${applied} migration(s) applied).` : 'Schema already up to date.');
}
