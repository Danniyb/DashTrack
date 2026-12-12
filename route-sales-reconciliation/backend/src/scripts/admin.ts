import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mysql from 'mysql2/promise';
import { config } from '../config';

/**
 * Production admin CLI (there is no public sign-up).
 *   npm run admin -- user <username> <role> "<Full name>" [vehiclePlate]   (cashiers need a plate)
 *   npm run admin -- vehicle <plate> <agentUsername>
 *   npm run admin -- list
 * Password is read from the PASSWORD env var, or generated and printed once.
 */
const [cmd, ...a] = process.argv.slice(2);
const ROLES = ['warehouse', 'cashier', 'agent', 'management', 'fsr', 'admin'];

(async () => {
  const c = await mysql.createConnection(config.db);
  try {
    if (cmd === 'user') {
      const [username, role, name, plate] = a;
      if (!username || !ROLES.includes(role) || !name) throw new Error(`Usage: user <username> <${ROLES.join('|')}> "<Full name>" [vehiclePlate]`);
      let vehicleId: number | null = null;
      if (role === 'cashier') {
        const [v] = (await c.query('SELECT id FROM vehicles WHERE plate = ?', [plate])) as any;
        if (!v.length) throw new Error('Cashiers need an existing vehicle plate as the last argument');
        vehicleId = v[0].id;
        const [dup] = (await c.query("SELECT username FROM users WHERE role = 'cashier' AND active = 1 AND vehicle_id = ?", [vehicleId])) as any;
        if (dup.length) throw new Error(`${plate} already has an active cashier (${dup[0].username}). Deactivate them first.`);
      }
      const password = process.env.PASSWORD ?? crypto.randomBytes(9).toString('base64url');
      await c.query('INSERT INTO users (name, username, password_hash, role, vehicle_id, must_change_password) VALUES (?,?,?,?,?,?)', [name, username, await bcrypt.hash(password, 10), role, vehicleId, process.env.PASSWORD ? 0 : 1]);
      console.log(`Created ${role} "${username}".${process.env.PASSWORD ? '' : ` Password (shown once): ${password}`}`);
    } else if (cmd === 'vehicle') {
      const [plate, agentUsername] = a;
      const [ag] = (await c.query("SELECT id FROM users WHERE username = ? AND role = 'agent'", [agentUsername])) as any;
      if (!plate || !ag.length) throw new Error('Usage: vehicle <plate> <agentUsername> (agent must exist)');
      await c.query('INSERT INTO vehicles (plate, agent_id) VALUES (?,?)', [plate, ag[0].id]);
      console.log(`Created vehicle ${plate} supervised by ${agentUsername}.`);
    } else if (cmd === 'list') {
      console.table((await c.query("SELECT u.username, u.role, u.name, v.plate AS vehicle, u.active FROM users u LEFT JOIN vehicles v ON v.id = u.vehicle_id ORDER BY u.role, u.username") as any)[0]);
      console.table((await c.query("SELECT v.plate, u.username AS agent FROM vehicles v LEFT JOIN users u ON u.id = v.agent_id ORDER BY v.plate") as any)[0]);
    } else throw new Error('Commands: user | vehicle | list');
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
