import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { H, iso, resetDb, start, today } from './helpers';

let call: Awaited<ReturnType<typeof start>>['call'];
let loginAs: Awaited<ReturnType<typeof start>>['login'];
let stop: () => Promise<void>;
let ag: { token: string; id: number }, wh: any, c1: any, c2: any, mg: any;
const T = (u: { token: string }) => u.token;

before(async () => {
  await resetDb();
  const s = await start();
  ({ call, stop } = s);
  loginAs = s.login;
  [ag, wh, c1, c2, mg] = await Promise.all(['agent1', 'warehouse1', 'cashier1', 'cashier2', 'mgmt1'].map((u) => s.login(u)));
});
after(() => stop());

const sale = (tripId: number, o: Partial<any> = {}) => ({
  id: randomUUID(), tripId, beerTypeId: 1, customerName: 'Test Customer', dozens: 1, paymentMethod: 'cash', soldAt: iso(Date.now()), ...o,
});
async function plannedLoadedTrip(plate: string, cashier: any, loaded: Record<number, number>) {
  const veh = (await call(T(ag), 'GET', `/vehicles?date=${today}`)).body.find((v: any) => v.plate === plate);
  const items = Object.entries(loaded).map(([b, n]) => ({ beerTypeId: Number(b), allocatedDozens: n }));
  const id = (await call(T(ag), 'POST', '/trips', { vehicleId: veh.id, date: today, items })).body.id as number;
  await call(T(wh), 'PUT', `/trips/${id}/loading`, { items: Object.entries(loaded).map(([b, n]) => ({ beerTypeId: Number(b), loadedDozens: n })) });
  return id;
}

describe('auth and role guards', () => {
  it('rejects bad credentials and anonymous calls', async () => {
    assert.equal((await call(null, 'POST', '/auth/login', { username: 'agent1', password: 'nope' })).status, 401);
    assert.equal((await call(null, 'GET', '/beer-types')).status, 401);
  });
  it('blocks roles from other roles\' actions on the server', async () => {
    assert.equal((await call(T(c1), 'POST', '/trips', { vehicleId: 1, date: today, items: [{ beerTypeId: 1, allocatedDozens: 1 }] })).status, 403);
    assert.equal((await call(T(ag), 'GET', '/reports/audit')).status, 403);
    assert.equal((await call(T(wh), 'POST', '/sales', sale(1))).status, 403);
  });
  it('locks out repeated failed logins', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call(null, 'POST', '/auth/login', { username: 'ghost', password: 'wrong' })).status;
    assert.equal(last, 429);
  });
});

describe('server-owned date', () => {
  it('exposes the company date so clients never guess "today" from the device clock', async () => {
    const r = await call(T(c1), 'GET', '/meta');
    assert.equal(r.body.today, today);
    assert.equal((await call(null, 'GET', '/meta')).status, 401);
  });
});

describe('daily flow with a shortage (AA-1001)', () => {
  let trip: number;
  const dupId = randomUUID();
  before(async () => {
    const veh = (await call(T(ag), 'GET', `/vehicles?date=${today}`)).body.find((v: any) => v.plate === 'AA-1001');
    trip = (await call(T(ag), 'POST', '/trips', { vehicleId: veh.id, date: today, items: [{ beerTypeId: 1, allocatedDozens: 50 }, { beerTypeId: 2, allocatedDozens: 30 }] })).body.id;
  });

  it('refuses sales until the warehouse has loaded', async () => {
    assert.equal((await call(T(c1), 'POST', '/sales', sale(trip))).status, 409);
  });
  it('lets the warehouse record actual quantities (different from the plan)', async () => {
    const r = await call(T(wh), 'PUT', `/trips/${trip}/loading`, { items: [{ beerTypeId: 1, loadedDozens: 48 }, { beerTypeId: 2, loadedDozens: 30 }] });
    assert.equal(r.status, 200);
    assert.equal((await call(T(c1), 'GET', '/trips/mine')).body.items.find((i: any) => i.beerTypeId === 1).loaded, 48);
  });
  it('is idempotent on the client-generated sale id', async () => {
    const s = sale(trip, { id: dupId, customerName: 'Dawit Yirgalem Hotel', dozens: 10 });
    assert.equal((await call(T(c1), 'POST', '/sales', s)).status, 201);
    const again = await call(T(c1), 'POST', '/sales', s);
    assert.equal(again.body.duplicate, true);
    assert.equal((await call(T(c1), 'GET', `/sales?tripId=${trip}`)).body.length, 1);
  });
  it('freezes prices: a later price change does not alter earlier sales', async () => {
    await call(T(c1), 'POST', '/sales', sale(trip, { beerTypeId: 2, dozens: 5, paymentMethod: 'bank_transfer', customerName: 'dawit yirgalem hotel' }));
    await call(T(mg), 'POST', '/beer-types/1/prices', { price: 1000 });
    const list = (await call(T(c1), 'GET', `/sales?tripId=${trip}`)).body;
    assert.deepEqual(list.map((s: any) => s.unitPrice).sort(), [780, 920]);
    await call(T(mg), 'POST', '/beer-types/1/prices', { price: 780 }); // restore for later tests
  });
  it('matches customer names case-insensitively (no duplicate record)', async () => {
    const r = (await call(T(ag), 'GET', '/customers/admin?q=dawit')).body;
    assert.equal(r.length, 1);
    assert.equal(r[0].salesCount, 2);
  });
  it('computes both reconciliation checks and flags the mismatch', async () => {
    await call(T(c1), 'POST', '/expenses', { id: randomUUID(), tripId: trip, amount: 150, description: 'City entry fee', incurredAt: iso(Date.now()) });
    const close = await call(T(c1), 'POST', `/trips/${trip}/close`, { returns: [{ beerTypeId: 1, returnedDozens: 36 }, { beerTypeId: 2, returnedDozens: 24 }], cashDeposited: 7500, bankTransferForwarded: 4600 });
    assert.equal(close.status, 200);
    const rec = (await call(T(ag), 'GET', `/trips/${trip}/reconciliation`)).body;
    assert.equal(rec.money.expected, 12400);              // 10*780 + 5*920
    assert.equal(rec.money.accounted, 12250);             // 7500 + 4600 + 150
    assert.equal(rec.money.difference, 150);
    assert.equal(rec.money.ok, false);
    const byBeer = Object.fromEntries(rec.stock.map((s: any) => [s.beerTypeId, s.difference]));
    assert.deepEqual(byBeer, { 1: 2, 2: 1 });             // loaded - sold - returned
    assert.equal(rec.ok, false);
  });
  it('records every mismatch permanently with the agent\'s reason, then locks the trip', async () => {
    const r = await call(T(ag), 'POST', `/trips/${trip}/reconcile`, { reasons: [{ kind: 'money', reason: 'Cash shortage' }, { kind: 'stock', beerTypeId: 1, reason: 'Cashier miscount' }] });
    assert.equal(r.status, 200);
    const d = (await call(T(mg), 'GET', '/reports/discrepancies')).body;
    assert.equal(d.length, 3);
    assert.equal(d.find((x: any) => x.kind === 'money').reason, 'Cash shortage');
    assert.equal(d.find((x: any) => x.kind === 'stock' && x.amount === 1).reason, null); // unexplained stays visible
    assert.equal((await call(T(c1), 'POST', '/sales', sale(trip))).status, 409);
  });
  it('returns leftovers to depot stock', async () => {
    const st = (await call(T(wh), 'GET', '/stock')).body;
    assert.equal(st.find((s: any) => s.beerTypeId === 1).dozens, 500 - 48 + 36);
    assert.equal(st.find((s: any) => s.beerTypeId === 2).dozens, 500 - 30 + 24);
  });
});

describe('a balanced day (AA-1002) has nothing to flag', () => {
  it('reconciles with zero discrepancies', async () => {
    const trip = await plannedLoadedTrip('AA-1002', c2, { 3: 20 });
    for (const d of [4, 6]) await call(T(c2), 'POST', '/sales', sale(trip, { beerTypeId: 3, dozens: d, customerName: 'Balanced Bar' }));
    await call(T(c2), 'POST', '/expenses', { id: randomUUID(), tripId: trip, amount: 100, description: 'Fuel', incurredAt: iso(Date.now()) });
    await call(T(c2), 'POST', `/trips/${trip}/close`, { returns: [{ beerTypeId: 3, returnedDozens: 10 }], cashDeposited: 6300, bankTransferForwarded: 0 }); // 10*640 = 6400 = 6300 + 100
    const rec = (await call(T(ag), 'GET', `/trips/${trip}/reconciliation`)).body;
    assert.equal(rec.ok, true);
    await call(T(ag), 'POST', `/trips/${trip}/reconcile`, {});
    const after = (await call(T(mg), 'GET', '/reports/discrepancies?vehicleId=2')).body;
    assert.equal(after.length, 0);
  });
});

describe('agent permissions', () => {
  it('denies privileged actions until management grants them, and revokes immediately', async () => {
    assert.equal((await call(T(ag), 'POST', '/beer-types/1/prices', { price: 800 })).status, 403);
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'price.change', granted: true });
    assert.equal((await call(T(ag), 'POST', '/beer-types/1/prices', { price: 780 })).status, 201);
    assert.equal((await call(T(ag), 'POST', '/beer-types', { name: 'X', price: 1 })).status, 403); // different privilege
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'price.change', granted: false });
    assert.equal((await call(T(ag), 'POST', '/beer-types/1/prices', { price: 800 })).status, 403);
  });
  it('audits grants and changes', async () => {
    const actions = (await call(T(mg), 'GET', '/reports/audit')).body.map((a: any) => a.action);
    for (const a of ['permission.grant', 'permission.revoke', 'price.change', 'trip.reconcile']) assert.ok(actions.includes(a), a);
  });
});

describe('promotions and customer merging', () => {
  let trip: number;
  before(async () => {
    // a fresh day isn't possible (one trip per vehicle/day), so use a past date trip via direct planning on yesterday
    const veh = (await call(T(ag), 'GET', `/vehicles?date=${today}`)).body.find((v: any) => v.plate === 'AA-1002');
    assert.ok(veh);
    // Re-open a loaded trip on the other vehicle for tomorrow's date to avoid the one-trip-per-day rule
    const tomorrow = new Date(Date.now() + 24 * H).toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
    trip = (await call(T(ag), 'POST', '/trips', { vehicleId: veh.id, date: tomorrow, items: [{ beerTypeId: 1, allocatedDozens: 20 }] })).body.id;
    await call(T(wh), 'PUT', `/trips/${trip}/loading`, { items: [{ beerTypeId: 1, loadedDozens: 20 }] });
  });
  const price = async (at: number, name = 'Promo Bar') => (await call(T(c2), 'POST', '/sales', sale(trip, { soldAt: iso(at), customerName: name }))).body.unitPrice;

  it('applies a promotion only inside its window, and only for authorised users', async () => {
    const now = Date.now();
    assert.equal((await call(T(ag), 'POST', '/promotions', { beerTypeId: 1, price: 500, startsAt: iso(now - H), endsAt: iso(now + H) })).status, 403);
    assert.equal((await call(T(mg), 'POST', '/promotions', { beerTypeId: 1, price: 500, startsAt: iso(now + H), endsAt: iso(now - H) })).status, 400);
    const p = (await call(T(mg), 'POST', '/promotions', { beerTypeId: 1, price: 500, startsAt: iso(now - H), endsAt: iso(now + H) })).body;
    assert.equal(await price(now), 500);
    assert.equal(await price(now - 3 * H), 780);          // before the window
    assert.equal(await price(now + 3 * H), 780);          // after the window
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await call(T(mg), 'POST', `/promotions/${p.id}/cancel`)).status, 200);
    assert.equal(await price(now - 0.5 * H), 500);        // made while running, synced after cancel: keeps promo
    assert.equal(await price(Date.now() + 2000), 780);    // made after cancel: base price
  });

  it('merges duplicate customers and redirects future sales', async () => {
    await call(T(c2), 'POST', '/sales', sale(trip, { customerName: 'Selam Cafe' }));
    await call(T(c2), 'POST', '/sales', sale(trip, { customerName: 'Selam Cafe Piassa' }));
    const list = (await call(T(ag), 'GET', '/customers/admin?q=Selam')).body;
    const [dup, keep] = [list.find((c: any) => c.name === 'Selam Cafe'), list.find((c: any) => c.name === 'Selam Cafe Piassa')];
    assert.equal((await call(T(ag), 'POST', '/customers/merge', { sourceId: dup.id, targetId: keep.id })).status, 403);
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'customer.merge', granted: true });
    assert.equal((await call(T(ag), 'POST', '/customers/merge', { sourceId: dup.id, targetId: dup.id })).status, 400);
    assert.equal((await call(T(ag), 'POST', '/customers/merge', { sourceId: dup.id, targetId: keep.id })).body.salesMoved, 1);
    await call(T(c2), 'POST', '/sales', sale(trip, { customerName: 'Selam Cafe' })); // old name again
    const after = (await call(T(ag), 'GET', '/customers/admin?q=Selam')).body;
    assert.deepEqual(after.map((c: any) => [c.name, c.salesCount]), [['Selam Cafe Piassa', 3]]);
  });
});

describe('restock chain', () => {
  it('walks the status trail and flags a short delivery without blocking stock', async () => {
    const before = (await call(T(wh), 'GET', '/stock')).body.find((s: any) => s.beerTypeId === 1).dozens;
    const id = (await call(T(wh), 'POST', '/restock', { note: 'need truck' })).body.id;
    assert.equal((await call(T(mg), 'POST', `/restock/${id}/order`, { items: [{ beerTypeId: 1, orderedDozens: 100 }] })).status, 409); // not forwarded yet
    await call(T(ag), 'POST', `/restock/${id}/forward`);
    await call(T(mg), 'POST', `/restock/${id}/order`, { items: [{ beerTypeId: 1, orderedDozens: 100 }] });
    await call(T(mg), 'POST', `/restock/${id}/transit`);
    const r = await call(T(wh), 'POST', `/restock/${id}/receive`, { items: [{ beerTypeId: 1, receivedDozens: 90 }] });
    assert.equal(r.body.status, 'received_discrepancy');
    assert.equal((await call(T(wh), 'GET', '/stock')).body.find((s: any) => s.beerTypeId === 1).dozens, before + 90);
    const events = (await call(T(mg), 'GET', '/restock')).body.find((x: any) => x.id === id).events.map((e: any) => e.status);
    assert.deepEqual(events, ['requested', 'forwarded', 'ordered', 'in_transit', 'received_discrepancy']);
  });
  it('confirms an exact delivery', async () => {
    const id = (await call(T(wh), 'POST', '/restock', {})).body.id;
    await call(T(ag), 'POST', `/restock/${id}/forward`);
    await call(T(mg), 'POST', `/restock/${id}/order`, { items: [{ beerTypeId: 2, orderedDozens: 50 }] });
    await call(T(mg), 'POST', `/restock/${id}/transit`);
    assert.equal((await call(T(wh), 'POST', `/restock/${id}/receive`, { items: [{ beerTypeId: 2, receivedDozens: 50 }] })).body.status, 'received_confirmed');
  });
});

describe('shift tracking', () => {
  it('stores points once even when the phone retries', async () => {
    const s = (await call(T(c1), 'POST', '/shifts/start', {})).body;
    assert.equal((await call(T(c1), 'POST', '/shifts/start', {})).body.id, s.id);
    const pts = [0, 1, 2].map((i) => ({ lat: 9.03 + i * 0.002, lng: 38.74, recordedAt: iso(Date.now() + i * 30000) }));
    await call(T(c1), 'POST', `/shifts/${s.id}/points`, { points: pts });
    await call(T(c1), 'POST', `/shifts/${s.id}/points`, { points: pts });
    assert.equal((await call(T(c1), 'POST', `/shifts/${s.id}/points`, { points: [{ lat: 99, lng: 0, recordedAt: iso(Date.now()) }] })).status, 400);
    await call(T(c1), 'POST', `/shifts/${s.id}/end`);
    const tripId = s.tripId ?? (await call(T(mg), 'GET', '/trips')).body[0].id;
    const route = (await call(T(mg), 'GET', `/shifts/route?tripId=${tripId}`)).body;
    assert.equal(route.shifts[0].points.length, 3);
    assert.equal((await call(T(c1), 'GET', `/shifts/route?tripId=${tripId}`)).status, 403);
  });
});

describe('sessions are checked against the database on every request', () => {
  it('ends a user\'s session immediately when management deactivates them, even with an unexpired token', async () => {
    const victim = await loginAs('mgmt2');
    assert.equal((await call(victim.token, 'GET', '/meta')).status, 200);
    assert.equal((await call(T(mg), 'POST', `/users/${victim.id}/active`, { active: false })).status, 200);
    assert.equal((await call(victim.token, 'GET', '/meta')).status, 401);
    assert.equal((await loginAs('mgmt2')).status, 401); // can't log in while inactive
    await call(T(mg), 'POST', `/users/${victim.id}/active`, { active: true });
    assert.equal((await call(victim.token, 'GET', '/meta')).status, 401); // the old token stays dead
    assert.equal((await loginAs('mgmt2')).status, 200);
  });
  it('lets management revoke all of a user\'s sessions; they can sign in again afterwards', async () => {
    const w = await loginAs('warehouse1');
    assert.equal((await call(w.token, 'GET', '/stock')).status, 200);
    assert.equal((await call(T(mg), 'POST', `/users/${w.id}/revoke`)).status, 200);
    assert.equal((await call(w.token, 'GET', '/stock')).status, 401);
    assert.equal((await call((await loginAs('warehouse1')).token, 'GET', '/stock')).status, 200);
  });
  it('protects the user admin routes and your own account', async () => {
    assert.equal((await call(T(ag), 'GET', '/users')).status, 403);
    assert.equal((await call(T(mg), 'POST', `/users/${mg.id}/active`, { active: false })).status, 400);
    const list = (await call(T(mg), 'GET', '/users')).body;
    assert.ok(list.length >= 6 && list.every((u: any) => !('password_hash' in u) && !('hash' in u)));
  });
});

describe('password change and admin reset', () => {
  it('validates the change, and ends other sessions while keeping the current one', async () => {
    const a = await loginAs('cashier2');
    const other = await loginAs('cashier2'); // a second device
    assert.equal((await call(a.token, 'POST', '/auth/password', { currentPassword: 'wrong-one', newPassword: 'new-pass-12345' })).status, 400);
    assert.equal((await call(a.token, 'POST', '/auth/password', { currentPassword: 'password123', newPassword: 'short' })).status, 400);
    assert.equal((await call(a.token, 'POST', '/auth/password', { currentPassword: 'password123', newPassword: 'password123' })).status, 400);
    assert.equal((await call(a.token, 'POST', '/auth/password', { currentPassword: 'password123', newPassword: 'my-cashier2-pass' })).status, 400); // contains username
    const ok = await call(a.token, 'POST', '/auth/password', { currentPassword: 'password123', newPassword: 'Tej-and-Injera-77' }, { 'x-return-token': '1' });
    assert.equal(ok.status, 200);
    assert.equal((await call(other.token, 'GET', '/meta')).status, 401);       // other device signed out
    assert.equal((await call(a.token, 'GET', '/meta')).status, 401);           // old token also dead
    assert.equal((await call(ok.body.token, 'GET', '/meta')).status, 200);     // fresh token works
    assert.equal((await loginAs('cashier2')).status, 401);                     // old password rejected
    assert.equal((await loginAs('cashier2', 'Tej-and-Injera-77')).status, 200);
  });
  it('forces a temporary password to be replaced before anything else works', async () => {
    const id = (await loginAs('cashier2', 'Tej-and-Injera-77')).id;
    const reset = await call(T(mg), 'POST', `/users/${id}/reset-password`);
    assert.equal(reset.status, 200);
    const temp = reset.body.tempPassword as string;
    assert.ok(temp.length >= 10);
    const s = await loginAs('cashier2', temp);
    assert.equal(s.body.user.mustChangePassword, true);
    const blocked = await call(s.token, 'GET', '/trips/mine');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await call(s.token, 'GET', '/auth/me')).body.mustChangePassword, true); // still allowed to see who they are
    const changed = await call(s.token, 'POST', '/auth/password', { currentPassword: temp, newPassword: 'Another-Good-Pass-9' }, { 'x-return-token': '1' });
    assert.equal(changed.status, 200);
    assert.equal((await call(changed.body.token, 'GET', '/meta')).status, 200);
    const actions = (await call(T(mg), 'GET', '/reports/audit')).body.map((a: any) => a.action);
    for (const a of ['user.deactivate', 'user.activate', 'user.revoke_sessions', 'user.reset_password', 'password.change']) assert.ok(actions.includes(a), a);
  });
});

describe('cookie sessions (what browsers use)', () => {
  const cookieOf = (h: Headers) => (h.getSetCookie?.() ?? []).find((c) => c.startsWith('rs_session=')) ?? '';
  it('sets an httpOnly SameSite=Strict cookie and does not expose the token in the response body', async () => {
    const r = await call(null, 'POST', '/auth/login', { username: 'agent1', password: 'password123' });
    const c = cookieOf(r.headers);
    assert.match(c, /HttpOnly/i);
    assert.match(c, /SameSite=Strict/i);
    assert.equal(r.body.token, undefined);
  });
  it('accepts the cookie, and blocks cross-site state-changing requests that carry it', async () => {
    const r = await call(null, 'POST', '/auth/login', { username: 'agent1', password: 'password123' });
    const cookie = cookieOf(r.headers).split(';')[0];
    const send = (headers: Record<string, string>) => call(null, 'POST', '/highlights', { message: 'cookie test' }, { Cookie: cookie, ...headers });
    assert.equal((await call(null, 'GET', '/meta', undefined, { Cookie: cookie })).status, 200);
    assert.equal((await send({ Origin: 'https://evil.example' })).status, 403);
    assert.equal((await send({})).status, 201);
  });
  it('logout clears the cookie', async () => {
    const r = await call(null, 'POST', '/auth/logout');
    assert.match(r.headers.getSetCookie().join(';'), /rs_session=;/);
  });
});

describe('adding employees and vehicles', () => {
  let a2: { id: number };
  let v1: number; // AA-3001, supervised by agent1
  let v2: number; // AA-3002, supervised by agent2
  const mkUser = (who: { token: string }, o: Record<string, unknown>) => call(who.token, 'POST', '/users', { name: 'Test Person', username: 'test.person', role: 'warehouse', ...o });

  it('refuses agents who have not been given the permissions', async () => {
    assert.equal((await mkUser(ag, { username: 'nope1' })).status, 403);
    assert.equal((await call(T(ag), 'POST', '/vehicles', { plate: 'AA-9999' })).status, 403);
    assert.equal((await call(T(ag), 'GET', '/users')).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${wh.id}/active`, { active: false })).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${wh.id}/revoke`)).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${wh.id}/reset-password`)).status, 403);
    assert.equal((await mkUser(await loginAs('warehouse1'), { username: 'nope2' })).status, 403);   // other roles never can (fresh login: an earlier test revoked the old session)
    assert.equal((await mkUser(c1, { username: 'nope3' })).status, 403);
  });

  it('lets management create vehicles for an agent, and any role of employee', async () => {
    const agents = (await call(T(mg), 'GET', '/users')).body.filter((u: any) => u.role === 'agent');
    assert.equal((await call(T(mg), 'POST', '/vehicles', { plate: 'AA-3001' })).status, 400);                         // needs an agent
    v1 = (await call(T(mg), 'POST', '/vehicles', { plate: 'aa-3001', agentId: agents[0].id })).body.id;               // plate normalised
    assert.equal((await call(T(mg), 'POST', '/vehicles', { plate: 'AA-3001', agentId: agents[0].id })).status, 409);   // duplicate plate
    assert.equal((await call(T(mg), 'POST', '/vehicles', { plate: '!', agentId: agents[0].id })).status, 400);
    const agent2 = await mkUser(mg, { name: 'Agent Two', username: 'agent2', role: 'agent' });
    assert.equal(agent2.status, 201);
    assert.equal(agent2.body.tempPassword.length >= 10, true);
    a2 = { id: agent2.body.id };
    v2 = (await call(T(mg), 'POST', '/vehicles', { plate: 'AA-3002', agentId: a2.id })).body.id;
    assert.equal((await mkUser(mg, { username: 'boss2', role: 'management' })).status, 201);
    assert.equal((await mkUser(mg, { username: 'wh.noveh', role: 'warehouse', vehicleId: v1 })).status, 400);        // only cashiers get a vehicle
    assert.equal((await mkUser(mg, { username: 'c.noveh', role: 'cashier' })).status, 400);                          // cashier needs one
  });

  it('validates usernames and rejects duplicates', async () => {
    assert.equal((await mkUser(mg, { username: 'Bad Name!' })).status, 400);
    assert.equal((await mkUser(mg, { username: 'ab' })).status, 400);
    assert.equal((await mkUser(mg, { username: 'agent1' })).status, 409);
    assert.equal((await mkUser(mg, { username: 'AGENT1' })).status, 409); // case-insensitive
  });

  it('new accounts start with a temporary password that must be changed', async () => {
    const r = await mkUser(mg, { username: 'wh.fresh' });
    const s = await loginAs('wh.fresh', r.body.tempPassword);
    assert.equal(s.body.user.mustChangePassword, true);
    assert.equal((await call(s.token, 'GET', '/stock')).status, 403);
  });

  it('with employee.add an agent can add and manage cashiers/warehouse staff only, and only on their own vehicles', async () => {
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'employee.add', granted: true });
    assert.equal((await mkUser(ag, { username: 'wh.byagent' })).status, 201);
    const c1Res = await mkUser(ag, { username: 'cash.v1', role: 'cashier', vehicleId: v1 });
    assert.equal(c1Res.status, 201);
    assert.equal((await mkUser(ag, { username: 'cash.v2', role: 'cashier', vehicleId: v2 })).status, 403);         // not their vehicle
    // privilege escalation attempts
    assert.equal((await mkUser(ag, { username: 'sneaky.a', role: 'agent' })).status, 403);
    assert.equal((await mkUser(ag, { username: 'sneaky.m', role: 'management' })).status, 403);
    assert.equal((await mkUser(ag, { username: 'sneaky.x', role: 'superuser' })).status, 400);
    assert.equal((await call(T(ag), 'POST', '/users', { name: 'Sneaky', username: 'sneaky.p', role: 'cashier', vehicleId: v1, permissions: ['price.change'] })).status, 409); // vehicle taken; extra field ignored

    // browsing users returns their cashiers and warehouse staff, but not management or other agents
    const userListRes = await call(T(ag), 'GET', '/users');
    assert.equal(userListRes.status, 200);
    assert.ok(userListRes.body.some((u: any) => u.username === 'cash.v1'));
    assert.ok(userListRes.body.some((u: any) => u.username === 'wh.byagent'));
    assert.ok(!userListRes.body.some((u: any) => u.role === 'agent' || u.role === 'management'));

    // cannot manage management or other agents
    assert.equal((await call(T(ag), 'POST', `/users/${mg.id}/reset-password`)).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${mg.id}/active`, { active: false })).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${mg.id}/revoke`)).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${a2.id}/reset-password`)).status, 403);
    assert.equal((await call(T(ag), 'POST', `/users/${a2.id}/active`, { active: false })).status, 403);

    // can manage their own cashier
    assert.equal((await call(T(ag), 'POST', `/users/${c1Res.body.id}/revoke`)).status, 200);
    const reset = await call(T(ag), 'POST', `/users/${c1Res.body.id}/reset-password`);
    assert.equal(reset.status, 200);
    assert.ok(reset.body.tempPassword.length >= 10);
  });

  it('allows only one active cashier per vehicle, including on reactivation', async () => {
    assert.equal((await mkUser(mg, { username: 'cash.dup', role: 'cashier', vehicleId: v1 })).status, 409);
    const first = (await call(T(mg), 'GET', '/users')).body.find((u: any) => u.username === 'cash.v1');
    await call(T(mg), 'POST', `/users/${first.id}/active`, { active: false });
    const second = await mkUser(mg, { username: 'cash.v1b', role: 'cashier', vehicleId: v1 });
    assert.equal(second.status, 201);
    const back = await call(T(mg), 'POST', `/users/${first.id}/active`, { active: true });
    assert.equal(back.status, 409);
    const row = (await call(T(ag), 'GET', '/vehicles/all')).body.find((v: any) => v.id === v1);
    assert.equal(row.cashierName, 'Test Person');
  });

  it('vehicle.add lets an agent add vehicles under themselves only', async () => {
    assert.equal((await call(T(ag), 'POST', '/vehicles', { plate: 'AA-3003' })).status, 403);
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'vehicle.add', granted: true });
    assert.equal((await call(T(ag), 'POST', '/vehicles', { plate: 'AA-3003', agentId: a2.id })).status, 403);     // can't assign to someone else
    const mine = await call(T(ag), 'POST', '/vehicles', { plate: 'AA-3003' });
    assert.equal(mine.status, 201);
    const list = (await call(T(ag), 'GET', '/vehicles/all')).body;
    assert.equal(list.find((v: any) => v.id === mine.body.id).agentId, ag.id);
    assert.ok(!list.some((v: any) => v.id === v2));                                                               // agent2's truck isn't visible
  });

  it('takes effect immediately when management revokes the permission', async () => {
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'employee.add', granted: false });
    assert.equal((await mkUser(ag, { username: 'late.one' })).status, 403);
    await call(T(mg), 'PUT', `/permissions/${ag.id}`, { permission: 'vehicle.add', granted: false });
    assert.equal((await call(T(ag), 'POST', '/vehicles', { plate: 'AA-3004' })).status, 403);
  });

  it('inactive vehicles drop out of planning but keep their history', async () => {
    assert.equal((await call(T(ag), 'POST', `/vehicles/${v1}/active`, { active: false })).status, 403);            // management only
    assert.equal((await call(T(mg), 'POST', `/vehicles/${v1}/active`, { active: false })).status, 200);
    const tomorrow = new Date(Date.now() + 48 * 3600e3).toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
    assert.equal((await call(T(ag), 'POST', '/trips', { vehicleId: v1, date: tomorrow, items: [{ beerTypeId: 1, allocatedDozens: 1 }] })).status, 409);
    assert.ok(!(await call(T(ag), 'GET', `/vehicles?date=${today}`)).body.some((v: any) => v.id === v1));
    assert.ok((await call(T(ag), 'GET', '/vehicles/all')).body.some((v: any) => v.id === v1 && !v.active));
  });

  it('records who created whom in the audit log, never the password', async () => {
    const audit = (await call(T(mg), 'GET', '/reports/audit')).body;
    const creates = audit.filter((a: any) => a.action === 'user.create');
    assert.ok(creates.some((a: any) => JSON.stringify(a.details).includes('"createdBy":"agent"')));
    assert.ok(creates.some((a: any) => JSON.stringify(a.details).includes('"createdBy":"management"')));
    for (const a of audit) assert.ok(!/password|temp/i.test(JSON.stringify(a.details ?? '')), 'no secrets in the audit log');
    for (const act of ['vehicle.create', 'vehicle.deactivate', 'permission.grant']) assert.ok(audit.some((a: any) => a.action === act), act);
  });
});
