import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { iso, resetDb, start, today } from './helpers';

/** v1.0 features: FSR role (FR-07, FR-37, FR-38, NFR-04), plan editing (FR-08), feedback (FR-45..49), System Admin. */
let s: Awaited<ReturnType<typeof start>>;
type U = { token: string; id: number };
let ag: U, wh: U, c1: U, c2: U, mg: U, fsr: U, adm: U;

before(async () => {
  await resetDb();
  s = await start();
  [ag, wh, c1, c2, mg, fsr, adm] = await Promise.all(['agent1', 'warehouse1', 'cashier1', 'cashier2', 'mgmt1', 'fsr1', 'admin1'].map((u) => s.login(u)));
});
after(() => s.stop());

const call = (u: U | null, m: string, p: string, b?: unknown) => s.call(u?.token ?? null, m, p, b);
const vehicleId = async (plate: string) => (await call(mg, 'GET', '/vehicles')).body.find((v: any) => v.plate === plate).id as number;
const sale = (tripId: number, o: Record<string, unknown> = {}) => ({
  id: randomUUID(), tripId, beerTypeId: 1, customerName: 'Ghion Hotel', dozens: 2, paymentMethod: 'cash', soldAt: iso(Date.now()), ...o,
});

/** Every key name that would reveal distributor money to the FSR. */
const MONEY_KEYS = /cash|deposit|bank|transfer|expense|settlement|discrepanc|mismatch|difference|accounted|payment|reference|reconciliation/i;
function assertNoMoney(value: unknown, where: string) {
  const walk = (v: any, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        assert.ok(!MONEY_KEYS.test(k), `${where}: money field "${path}.${k}" sent to the FSR`);
        walk(x, `${path}.${k}`);
      }
  };
  walk(value, '$');
}

describe('FR-07 / FR-08: trip planning by the FSR and plan editing by the agent', () => {
  let tripId: number;
  it('lets the FSR plan a trip for any active vehicle; one trip per vehicle per date still holds', async () => {
    const v = await vehicleId('AA-1001');
    const r = await call(fsr, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 1, allocatedDozens: 40 }, { beerTypeId: 2, allocatedDozens: 20 }] });
    assert.equal(r.status, 201);
    tripId = r.body.id;
    assert.equal((await call(ag, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 1, allocatedDozens: 1 }] })).status, 409);
    const plans = (await call(fsr, 'GET', '/fsr/plans')).body;
    assert.equal(plans.find((p: any) => p.id === tripId).plannedByRole, 'fsr');
  });
  it('validates plans: no past dates, no duplicate or unknown beer types, at least one dozen', async () => {
    const v = await vehicleId('AA-1002');
    assert.equal((await call(fsr, 'POST', '/trips', { vehicleId: v, date: '2020-01-01', items: [{ beerTypeId: 1, allocatedDozens: 5 }] })).status, 400);
    assert.equal((await call(fsr, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 1, allocatedDozens: 5 }, { beerTypeId: 1, allocatedDozens: 2 }] })).status, 400);
    assert.equal((await call(fsr, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 999, allocatedDozens: 5 }] })).status, 400);
    assert.equal((await call(fsr, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 1, allocatedDozens: 0 }] })).status, 400);
  });
  it('shows the agent who planned it, and lets the agent change the FSR\'s plan before loading', async () => {
    const list = (await call(ag, 'GET', '/trips')).body;
    assert.equal(list.find((t: any) => t.id === tripId).plannedBy, 'FSR Meron');
    const r = await call(ag, 'PUT', `/trips/${tripId}/plan`, { items: [{ beerTypeId: 1, allocatedDozens: 30 }, { beerTypeId: 3, allocatedDozens: 10 }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.items.map((i: any) => [i.beerTypeId, i.allocated]).sort(), [[1, 30], [3, 10]]);
    assert.equal(r.body.updatedBy, 'Agent Abebe');
    const audit = (await call(mg, 'GET', '/reports/audit')).body;
    assert.ok(audit.some((a: any) => a.action === 'trip.plan_update' && a.entityId === String(tripId)));
  });
  it('does not let the FSR, cashier, warehouse or management edit a plan', async () => {
    for (const u of [fsr, c1, wh, mg]) assert.equal((await call(u, 'PUT', `/trips/${tripId}/plan`, { items: [{ beerTypeId: 1, allocatedDozens: 1 }] })).status, 403);
  });
  it('gives the warehouse man the plan and quantities but not the money handed in', async () => {
    const d = (await call(wh, 'GET', `/trips/${tripId}`)).body;
    assert.ok(Array.isArray(d.items));
    assert.equal('settlement' in d, false);
    assert.equal('settlement' in (await call(ag, 'GET', `/trips/${tripId}`)).body, true);
  });
  it('locks the plan once the warehouse records the loading', async () => {
    await call(wh, 'PUT', `/trips/${tripId}/loading`, { items: [{ beerTypeId: 1, loadedDozens: 30 }, { beerTypeId: 3, loadedDozens: 10 }] });
    const r = await call(ag, 'PUT', `/trips/${tripId}/plan`, { items: [{ beerTypeId: 1, allocatedDozens: 99 }] });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /locked/);
  });
  it('an agent cannot edit a trip of a vehicle he does not supervise', async () => {
    const other = (await call(mg, 'POST', '/users', { name: 'Agent Two', username: 'agent2', role: 'agent' })).body;
    const v = (await call(mg, 'POST', '/vehicles', { plate: 'AA-2001', agentId: other.id })).body.id;
    const t = (await call(fsr, 'POST', '/trips', { vehicleId: v, date: today, items: [{ beerTypeId: 1, allocatedDozens: 5 }] })).body.id;
    assert.equal((await call(ag, 'PUT', `/trips/${t}/plan`, { items: [{ beerTypeId: 1, allocatedDozens: 6 }] })).status, 403);
  });

  describe('FR-37 / FR-38 / NFR-04: the FSR sees confirmed sales only, never money', () => {
    before(async () => {
      for (const o of [{ dozens: 5 }, { dozens: 3, customerName: 'Sheraton Bar', paymentMethod: 'bank_transfer', bankReference: 'TXN-9' }, { beerTypeId: 3, dozens: 4 }])
        await call(c1, 'POST', '/sales', sale(tripId, o));
      await call(c1, 'POST', '/expenses', { id: randomUUID(), tripId, amount: 120, description: 'Fuel', incurredAt: iso(Date.now()) });
    });
    it('hides a trip until the agent has reconciled it', async () => {
      assert.equal((await call(fsr, 'GET', `/fsr/trips/${tripId}`)).status, 404);
      assert.equal((await call(fsr, 'GET', '/fsr/trips')).body.length, 0);
      const a = (await call(fsr, 'GET', '/fsr/analytics?range=all')).body;
      assert.equal(a.beers.length, 0);
    });
    it('after reconciliation shows sales by beer type, customer and vehicle with dozens, price and value', async () => {
      await call(c1, 'POST', `/trips/${tripId}/close`, { returns: [{ beerTypeId: 1, returnedDozens: 22 }, { beerTypeId: 3, returnedDozens: 6 }], cashDeposited: 5000, bankTransferForwarded: 2340 });
      assert.equal((await call(ag, 'POST', `/trips/${tripId}/reconcile`, { reasons: [{ kind: 'money', reason: 'short' }] })).status, 200);
      const list = (await call(fsr, 'GET', '/fsr/trips')).body;
      assert.equal(list.length, 1);
      assert.equal(list[0].salesValue, 8 * 780 + 4 * 640);
      const d = (await call(fsr, 'GET', `/fsr/trips/${tripId}`)).body;
      assert.equal(d.plate, 'AA-1001');
      assert.deepEqual(d.byBeer.map((b: any) => [b.beerType, b.dozens, b.pricePerDozen, b.salesValue]), [['Dashen Beer', 8, 780, 6240], ['Dashen Draft', 4, 640, 2560]]);
      assert.deepEqual(d.byCustomer.map((c: any) => c.customer), ['Ghion Hotel', 'Sheraton Bar']);
      assert.equal(d.lines.length, 3);
      const a = (await call(fsr, 'GET', '/fsr/analytics?range=all')).body;
      assert.equal(a.vehicles[0].plate, 'AA-1001');
      assert.equal(a.customersByValue[0].name, 'Ghion Hotel');
    });
    it('never includes cash, deposits, transfers, payment methods, expenses or mismatches in any FSR response', async () => {
      for (const p of ['/fsr/trips', `/fsr/trips/${tripId}`, '/fsr/analytics?range=all', '/fsr/plans', '/feedback', '/vehicles', '/beer-types', '/auth/me'])
        assertNoMoney((await call(fsr, 'GET', p)).body, p);
    });
    it('refuses every money endpoint for the FSR on the server', async () => {
      const denied: [string, string][] = [
        ['GET', `/trips/${tripId}`], ['GET', `/trips/${tripId}/reconciliation`], ['GET', `/sales?tripId=${tripId}`],
        ['GET', `/expenses?tripId=${tripId}`], ['GET', '/reports/discrepancies'], ['GET', '/analytics'], ['GET', '/trips'],
        ['GET', `/shifts/route?tripId=${tripId}`], ['GET', '/highlights'], ['GET', '/reports/audit'], ['GET', '/customers/admin'],
        ['POST', `/trips/${tripId}/reconcile`], ['POST', `/trips/${tripId}/close`],
      ];
      for (const [m, p] of denied) assert.equal((await call(fsr, m, p, m === 'POST' ? {} : undefined)).status, 403, `${m} ${p} must be refused`);
    });
  });
});

describe('FR-45..FR-49: customer feedback', () => {
  const fbId = randomUUID();
  it('lets the FSR record feedback and sending it twice stores it once (offline retry)', async () => {
    const body = { id: fbId, customerName: 'ghion hotel', type: 'stock_out', comment: 'Ran out of Dashen Beer on Saturday', recordedAt: iso(Date.now() - 3600e3) };
    assert.equal((await call(fsr, 'POST', '/feedback', body)).status, 201);
    const again = await call(fsr, 'POST', '/feedback', body);
    assert.deepEqual([again.status, again.body.duplicate], [200, true]);
    const mine = (await call(fsr, 'GET', '/feedback')).body;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].customerName, 'Ghion Hotel'); // matched the existing customer, case-insensitively
    assert.equal(mine[0].status, 'new');
  });
  it('validates type, comment and time', async () => {
    const base = { id: randomUUID(), customerName: 'X', type: 'price', comment: 'ok', recordedAt: iso(Date.now()) };
    assert.equal((await call(fsr, 'POST', '/feedback', { ...base, type: 'weather' })).status, 400);
    assert.equal((await call(fsr, 'POST', '/feedback', { ...base, comment: '  ' })).status, 400);
    assert.equal((await call(fsr, 'POST', '/feedback', { ...base, recordedAt: iso(Date.now() + 864e5) })).status, 400);
    assert.equal((await call(fsr, 'POST', '/feedback', { ...base, id: 'not-a-uuid' })).status, 400);
  });
  it('only the FSR records feedback', async () => {
    for (const u of [ag, mg, c1, wh, adm])
      assert.equal((await call(u, 'POST', '/feedback', { id: randomUUID(), customerName: 'X', type: 'other', comment: 'x', recordedAt: iso(Date.now()) })).status, 403);
  });
  it('agent and management read all feedback; cashier, warehouse and admin cannot', async () => {
    assert.equal((await call(ag, 'GET', '/feedback')).body.length, 1);
    assert.equal((await call(mg, 'GET', '/feedback?status=new&type=stock_out')).body.length, 1);
    for (const u of [c1, wh, adm]) assert.equal((await call(u, 'GET', '/feedback')).status, 403);
  });
  it('agent or management marks it handled (who and when); the FSR sees the status; no replies', async () => {
    assert.equal((await call(fsr, 'POST', `/feedback/${fbId}/handled`)).status, 403);
    const r = await call(ag, 'POST', `/feedback/${fbId}/handled`);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'handled');
    assert.equal(r.body.handledBy, 'Agent Abebe');
    assert.ok(r.body.handledAt);
    const second = await call(mg, 'POST', `/feedback/${fbId}/handled`); // first record is kept
    assert.equal(second.body.handledBy, 'Agent Abebe');
    const mine = (await call(fsr, 'GET', '/feedback')).body;
    assert.equal(mine[0].status, 'handled');
    assert.equal((await call(ag, 'POST', `/feedback/${randomUUID()}/handled`)).status, 404);
    assert.equal((await call(ag, 'POST', `/feedback/${fbId}/reply`, { text: 'hi' })).status, 404);
  });
});

describe('System Admin role', () => {
  it('manages users: create any role, edit role/vehicle, deactivate, reset password', async () => {
    const u = await call(adm, 'POST', '/users', { name: 'Warehouse Two', username: 'warehouse2', role: 'warehouse' });
    assert.equal(u.status, 201);
    assert.equal((await call(adm, 'PATCH', `/users/${u.body.id}`, { name: 'Warehouse Second' })).status, 200);
    assert.equal((await call(adm, 'POST', `/users/${u.body.id}/reset-password`)).status, 200);
    assert.equal((await call(adm, 'POST', `/users/${u.body.id}/active`, { active: false })).status, 200);
    assert.equal((await call(adm, 'GET', '/users')).status, 200);
  });
  it('manages vehicles: create, reassign agent, assign a cashier, deactivate', async () => {
    const v = (await call(adm, 'POST', '/vehicles', { plate: 'AA-3001', agentId: ag.id })).body.id;
    const agent2 = (await call(adm, 'GET', '/users')).body.find((x: any) => x.username === 'agent2');
    assert.equal((await call(adm, 'PATCH', `/vehicles/${v}`, { agentId: agent2.id })).status, 200);
    const cashier = (await call(adm, 'POST', '/users', { name: 'Cashier Three', username: 'cashier3', role: 'cashier', vehicleId: v })).body;
    assert.ok(cashier.tempPassword);
    assert.equal((await call(adm, 'PATCH', `/users/${cashier.id}`, { vehicleId: await vehicleId('AA-1002') })).status, 409); // AA-1002 has a cashier
    assert.equal((await call(adm, 'POST', `/vehicles/${v}/active`, { active: false })).status, 200);
    assert.equal((await call(adm, 'GET', '/system')).body.migrations.at(-1).id, '004_fsr_feedback_admin');
  });
  it('allows only one active FSR (BR-15)', async () => {
    const r = await call(adm, 'POST', '/users', { name: 'FSR Two', username: 'fsr2', role: 'fsr' });
    assert.equal(r.status, 409);
  });
  it('cannot see or change financial data', async () => {
    const denied: [string, string][] = [
      ['GET', '/trips'], ['GET', '/trips/1'], ['GET', '/analytics'], ['GET', '/sales?tripId=1'], ['GET', '/expenses?tripId=1'],
      ['GET', '/reports/discrepancies'], ['GET', '/reports/audit'], ['GET', '/beer-types'], ['GET', '/stock'], ['GET', '/restock'],
      ['GET', '/promotions'], ['GET', '/highlights'], ['GET', '/fsr/trips'], ['GET', '/feedback'], ['GET', '/customers'],
      ['POST', '/beer-types/1/prices'], ['PUT', `/permissions/${ag.id}`],
    ];
    for (const [m, p] of denied) assert.equal((await call(adm, m, p, m === 'GET' ? undefined : {})).status, 403, `${m} ${p} must be refused for admin`);
  });
  it('management keeps its FR-05 user powers', async () => {
    const list = (await call(mg, 'GET', '/users')).body;
    const w2 = list.find((x: any) => x.username === 'warehouse2');
    assert.equal((await call(mg, 'POST', `/users/${w2.id}/active`, { active: true })).status, 200);
    assert.equal((await call(mg, 'POST', `/users/${w2.id}/revoke`)).status, 200);
  });
});
