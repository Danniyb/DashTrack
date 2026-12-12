import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import { config } from '../config';

/** Demo data. All demo accounts use the password "password123". Never run against real data. */
export async function seedDemo(c: mysql.Connection) {
  const hash = await bcrypt.hash('password123', 10);
  const user = async (name: string, username: string, role: string, vehicleId: number | null = null) =>
    ((await c.query('INSERT INTO users (name, username, password_hash, role, vehicle_id) VALUES (?,?,?,?,?)', [name, username, hash, role, vehicleId])) as any)[0].insertId as number;

  const mgmt = await user('Management 1', 'mgmt1', 'management');
  await user('Management 2', 'mgmt2', 'management');
  const agent = await user('Agent Abebe', 'agent1', 'agent');
  await user('Warehouse Kebede', 'warehouse1', 'warehouse');
  await user('FSR Meron', 'fsr1', 'fsr'); // Dashen Brewery Company's representative (one per distributor company)
  await user('System Admin', 'admin1', 'admin'); // technical role: users, vehicles, system information; no financial data
  const v1 = ((await c.query('INSERT INTO vehicles (plate, agent_id) VALUES (?,?)', ['AA-1001', agent])) as any)[0].insertId;
  const v2 = ((await c.query('INSERT INTO vehicles (plate, agent_id) VALUES (?,?)', ['AA-1002', agent])) as any)[0].insertId;
  await user('Cashier Dawit', 'cashier1', 'cashier', v1);
  await user('Cashier Selam', 'cashier2', 'cashier', v2);

  for (const [name, price] of [['Dashen Beer', 780], ['Dashen Premium', 920], ['Dashen Draft', 640]] as const) {
    const id = ((await c.query('INSERT INTO beer_types (name) VALUES (?)', [name])) as any)[0].insertId;
    await c.query('INSERT INTO beer_prices (beer_type_id, price_per_dozen, effective_from, created_by) VALUES (?,?,?,?)', [id, price, new Date('2024-01-01T00:00:00Z'), mgmt]);
    await c.query('INSERT INTO warehouse_stock (beer_type_id, dozens) VALUES (?,?)', [id, 500]);
  }
}

if (require.main === module) {
  (async () => {
    const c = await mysql.createConnection(config.db);
    const [[{ n }]] = (await c.query('SELECT COUNT(*) AS n FROM users')) as any;
    if (n > 0) console.log('Users already exist — seed skipped.');
    else {
      await seedDemo(c);
      console.log('Seeded. Log in as cashier1 / cashier2 / warehouse1 / agent1 / mgmt1 / fsr1 / admin1 — password: password123');
    }
    await c.end();
  })().catch((e) => { console.error(e); process.exit(1); });
}
