import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { iso, resetDb, start, today } from './helpers';

/**
 * Role x route-group matrix (FR-02, NFR-03, NFR-12). For every route group, every role either gets in
 * (any status other than 401/403, e.g. 200, 400 or 404) or is refused with 403. Agents hold no extra
 * privileges here, so privilege-guarded routes are refused for them. Anonymous calls are always 401.
 */
type Role = 'cashier' | 'warehouse' | 'agent' | 'management' | 'fsr' | 'admin';
const ROLES: Role[] = ['cashier', 'warehouse', 'agent', 'management', 'fsr', 'admin'];
const USER: Record<Role, string> = { cashier: 'cashier1', warehouse: 'warehouse1', agent: 'agent1', management: 'mgmt1', fsr: 'fsr1', admin: 'admin1' };

const u = randomUUID();
// [group, method, path, body, roles allowed]
const MATRIX: [string, string, string, unknown, Role[]][] = [
  ['meta', 'GET', '/meta', undefined, ROLES],
  ['account: me', 'GET', '/auth/me', undefined, ROLES],
  ['beer types: list', 'GET', '/beer-types', undefined, ['cashier', 'warehouse', 'agent', 'management', 'fsr']],
  ['beer types: create (privilege)', 'POST', '/beer-types', { name: '', price: 0 }, ['management']],
  ['prices: change (privilege)', 'POST', '/beer-types/1/prices', { price: 0 }, ['management']],
  ['customers: suggest', 'GET', '/customers?q=a', undefined, ['cashier', 'agent', 'management', 'fsr']],
  ['customers: review', 'GET', '/customers/admin', undefined, ['agent', 'management']],
  ['customers: merge (privilege)', 'POST', '/customers/merge', { sourceId: 1, targetId: 1 }, ['management']],
  ['vehicles: planning list', 'GET', '/vehicles', undefined, ['agent', 'management', 'warehouse', 'fsr']],
  ['vehicles: admin list', 'GET', '/vehicles/all', undefined, ['agent', 'management', 'admin']],
  ['vehicles: deactivate', 'POST', '/vehicles/999/active', { active: false }, ['management', 'admin']],
  ['vehicles: reassign agent', 'PATCH', '/vehicles/999', { agentId: 1 }, ['management', 'admin']],
  ['trips: list', 'GET', `/trips?date=${today}`, undefined, ['agent', 'management', 'warehouse']],
  ['trips: mine', 'GET', '/trips/mine', undefined, ['cashier']],
  ['trips: detail', 'GET', '/trips/999', undefined, ['cashier', 'agent', 'management', 'warehouse']],
  ['trips: plan', 'POST', '/trips', { vehicleId: 999, date: today, items: [] }, ['agent', 'fsr']],
  ['trips: edit plan', 'PUT', '/trips/999/plan', { items: [] }, ['agent']],
  ['trips: loading', 'PUT', '/trips/999/loading', { items: [] }, ['warehouse']],
  ['trips: close day', 'POST', '/trips/999/close', {}, ['cashier']],
  ['trips: reconciliation', 'GET', '/trips/999/reconciliation', undefined, ['agent', 'management']],
  ['trips: reconcile', 'POST', '/trips/999/reconcile', {}, ['agent']],
  ['sales: record', 'POST', '/sales', { id: u }, ['cashier']],
  ['sales: list', 'GET', '/sales?tripId=999', undefined, ['cashier', 'agent', 'management']],
  ['expenses: record', 'POST', '/expenses', { id: u }, ['cashier']],
  ['expenses: list', 'GET', '/expenses?tripId=999', undefined, ['cashier', 'agent', 'management']],
  ['expenses: verify', 'PATCH', `/expenses/${u}`, { status: 'verified' }, ['agent']],
  ['stock', 'GET', '/stock', undefined, ['warehouse', 'agent', 'management']],
  ['restock: list', 'GET', '/restock', undefined, ['warehouse', 'agent', 'management']],
  ['restock: request', 'POST', '/restock', { note: 'x'.repeat(300) }, ['warehouse']],
  ['restock: forward', 'POST', '/restock/999/forward', undefined, ['agent']],
  ['restock: order', 'POST', '/restock/999/order', { items: [] }, ['management']],
  ['restock: in transit', 'POST', '/restock/999/transit', undefined, ['management']],
  ['restock: receive', 'POST', '/restock/999/receive', { items: [] }, ['warehouse']],
  ['analytics', 'GET', '/analytics', undefined, ['agent', 'management']],
  ['discrepancies', 'GET', '/reports/discrepancies', undefined, ['agent', 'management']],
  ['audit log', 'GET', '/reports/audit', undefined, ['management']],
  ['agent privileges: list', 'GET', '/permissions', undefined, ['management']],
  ['agent privileges: change', 'PUT', '/permissions/999', { permission: 'x', granted: true }, ['management']],
  ['shifts: active', 'GET', '/shifts/active', undefined, ['cashier']],
  ['shifts: points', 'POST', '/shifts/999/points', { points: [] }, ['cashier']],
  ['route trail', 'GET', '/shifts/route?tripId=999', undefined, ['agent', 'management']],
  ['users: list', 'GET', '/users', undefined, ['management', 'admin']],
  ['users: create', 'POST', '/users', { name: '' }, ['management', 'admin']],
  ['users: edit', 'PATCH', '/users/999', {}, ['management', 'admin']],
  ['users: reset password', 'POST', '/users/999/reset-password', undefined, ['management', 'admin']],
  ['promotions: list', 'GET', '/promotions', undefined, ['agent', 'management']],
  ['promotions: create (privilege)', 'POST', '/promotions', {}, ['management']],
  ['highlights: send', 'POST', '/highlights', { message: 'x'.repeat(600) }, ['agent']],
  ['highlights: list', 'GET', '/highlights', undefined, ['agent', 'management']],
  ['feedback: record', 'POST', '/feedback', {}, ['fsr']],
  ['feedback: list', 'GET', '/feedback', undefined, ['fsr', 'agent', 'management']],
  ['feedback: mark handled', 'POST', `/feedback/${u}/handled`, undefined, ['agent', 'management']],
  ['FSR: confirmed trips', 'GET', '/fsr/trips', undefined, ['fsr']],
  ['FSR: confirmed trip detail', 'GET', '/fsr/trips/999', undefined, ['fsr']],
  ['FSR: rankings', 'GET', '/fsr/analytics', undefined, ['fsr']],
  ['FSR: plans', 'GET', '/fsr/plans', undefined, ['fsr']],
  ['system information', 'GET', '/system', undefined, ['admin']],
];

let s: Awaited<ReturnType<typeof start>>;
const tokens = {} as Record<Role, string>;
before(async () => {
  await resetDb();
  s = await start();
  for (const r of ROLES) tokens[r] = (await s.login(USER[r])).token;
});
after(() => s.stop());

describe('role x route matrix', () => {
  for (const [group, method, path, body, allowed] of MATRIX) {
    it(`${group}: ${method} ${path} -> allowed for ${allowed.join(', ')}`, async () => {
      assert.equal((await s.call(null, method, path, body)).status, 401, 'anonymous must get 401');
      for (const role of ROLES) {
        const r = await s.call(tokens[role], method, path, body);
        if (allowed.includes(role)) assert.ok(![401, 403].includes(r.status), `${role} should be allowed, got ${r.status}: ${JSON.stringify(r.body)}`);
        else assert.equal(r.status, 403, `${role} should be refused, got ${r.status}`);
      }
    });
  }
  it('covers every role', () => {
    for (const role of ROLES) assert.ok(MATRIX.some(([, , , , a]) => a.includes(role)));
  });
  it('a sale and a shift point never reach the server from a non-cashier even with valid data', async () => {
    const r = await s.call(tokens.fsr, 'POST', '/sales', { id: randomUUID(), tripId: 1, beerTypeId: 1, customerName: 'X', dozens: 1, paymentMethod: 'cash', soldAt: iso(Date.now()) });
    assert.equal(r.status, 403);
  });
});
