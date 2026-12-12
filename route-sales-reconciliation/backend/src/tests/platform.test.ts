import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { AddressInfo } from 'net';
import mysql from 'mysql2/promise';
import { config, productionProblems } from '../config';
import { errorHandler, rateLimit } from '../middleware';
import { migrate } from '../migrations';
import { resetDb, start } from './helpers';

let s: Awaited<ReturnType<typeof start>>;
let mg: string;
before(async () => {
  await resetDb();
  s = await start();
  mg = (await s.login('mgmt1')).token;
});
after(() => s.stop());

describe('platform: health, errors, headers', () => {
  it('health check answers without a session and proves the database is up', async () => {
    const r = await s.call(null, 'GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.db, 'up');
  });
  it('sends security headers and hides the framework', async () => {
    const r = await s.call(null, 'GET', '/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
  it('uses one error format: { error, code } with field details for validation errors', async () => {
    const v = await s.call(mg, 'POST', '/beer-types', { name: '', price: -1 });
    assert.equal(v.status, 400);
    assert.equal(v.body.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(v.body.details) && v.body.details.some((d: any) => d.field === 'price'));
    const nf = await s.call(mg, 'GET', '/no-such-thing');
    assert.equal(nf.status, 404);
    assert.equal(nf.body.code, 'NOT_FOUND');
    const forbidden = await s.call((await s.login('cashier1')).token, 'GET', '/reports/audit');
    assert.deepEqual([forbidden.status, forbidden.body.code], [403, 'FORBIDDEN']);
    const anon = await s.call(null, 'GET', '/beer-types');
    assert.deepEqual([anon.status, anon.body.code], [401, 'UNAUTHORIZED']);
  });
  it('rejects malformed JSON, bad ids and bad query values with 400', async () => {
    const r = await fetch(`${s.base}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json',
    });
    assert.equal(r.status, 400);
    assert.equal(((await r.json()) as any).code, 'BAD_REQUEST');
    assert.equal((await s.call(mg, 'GET', '/trips/abc')).status, 400);
    assert.equal((await s.call(mg, 'GET', '/trips?date=12-12-2026')).status, 400);
    assert.equal((await s.call(mg, 'GET', '/analytics?range=year')).status, 400);
    assert.equal((await s.call(mg, 'GET', '/sales?tripId=x')).status, 400);
  });
  it('never sends a stack trace to the client', async () => {
    const app = express();
    app.get('/boom', () => { throw new Error('secret internals at /srv/app.ts:12'); });
    app.use(errorHandler);
    const srv = app.listen(0);
    const r = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/boom`);
    const body = (await r.json()) as any;
    srv.close();
    assert.equal(r.status, 500);
    assert.deepEqual(body, { error: 'Something went wrong on the server', code: 'INTERNAL' });
  });
});

describe('platform: pagination', () => {
  it('list endpoints accept limit/offset and report the total in X-Total-Count', async () => {
    const all = await s.call(mg, 'GET', '/reports/audit');
    const total = Number(all.headers.get('x-total-count'));
    assert.ok(Number.isInteger(total));
    const p = await s.call(mg, 'GET', '/promotions?limit=1&offset=0');
    assert.equal(p.status, 200);
    assert.ok(p.headers.get('x-total-count') !== null);
    assert.equal((await s.call(mg, 'GET', '/promotions?limit=0')).status, 400);
    assert.equal((await s.call(mg, 'GET', '/promotions?limit=500')).status, 400);
  });
});

describe('platform: login rate limit (per IP)', () => {
  it('answers 429 with Retry-After once the limit is passed', async () => {
    const app = express();
    app.get('/x', rateLimit({ max: 3, windowMs: 60_000, key: () => 'k', message: 'slow down' }), (_q, r) => { r.json({ ok: true }); });
    app.use(errorHandler);
    const srv = app.listen(0);
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/x`;
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await fetch(url)).status);
    const last = await fetch(url);
    srv.close();
    assert.deepEqual(codes, [200, 200, 200, 429]);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
    assert.equal(((await last.json()) as any).code, 'RATE_LIMITED');
  });
});

describe('platform: production configuration checks (NFR-05)', () => {
  it('refuses default or short secrets and default DB passwords', () => {
    assert.ok(productionProblems({ JWT_SECRET: 'dev-secret-change-me', DB_PASSWORD: 'x9!' }).length > 0);
    assert.ok(productionProblems({ JWT_SECRET: 'short', DB_PASSWORD: 'x9!' }).some((p) => p.includes('32')));
    assert.ok(productionProblems({ JWT_SECRET: 'a'.repeat(64), DB_PASSWORD: 'route_sales' }).some((p) => p.includes('DB_PASSWORD')));
    assert.deepEqual(productionProblems({ JWT_SECRET: 'a'.repeat(64), DB_PASSWORD: 'Str0ng-and-unique' }), []);
  });
});

describe('platform: migrations', () => {
  it('are versioned and idempotent (running again changes nothing)', async () => {
    const c = await mysql.createConnection({ ...config.db, multipleStatements: true });
    const logs: string[] = [];
    await migrate(c, (m) => logs.push(m));
    await migrate(c, (m) => logs.push(m));
    const [r] = (await c.query('SELECT id FROM schema_migrations ORDER BY id')) as any;
    await c.end();
    assert.ok(r.length >= 3);
    assert.equal(r[0].id, '001_base_schema');
    assert.equal(logs.at(-1), 'Schema already up to date.');
  });
});
