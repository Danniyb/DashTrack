import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'fs';
const URL = 'http://localhost:4173';
fs.mkdirSync('./e2e-shots', { recursive: true });
const ARGS = chromium.args.filter((a) => !['--single-process', '--no-zygote'].includes(a)).concat('--no-sandbox');
const EXE = await chromium.executablePath();
const browsers = [];
const launch = async () => { const b = await puppeteer.launch({ args: ARGS, executablePath: EXE, headless: 'shell' }); browsers.push(b); return b; };
const problems = [];
const click = async (page, text) => {
  const ok = await page.evaluate((t) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t && !x.disabled); if (b) { b.click(); return true; } return false; }, text);
  if (!ok) throw new Error('button missing/disabled: ' + text);
};
const waitText = (page, t, timeout = 15000) => page.waitForFunction((s) => document.body.innerText.includes(s), { timeout }, t);
const gone = (page, t, timeout = 30000) => page.waitForFunction((s) => !document.body.innerText.includes(s), { timeout }, t);
const body = (page) => page.evaluate(() => document.body.innerText);
const shot = (page, n) => page.screenshot({ path: `./e2e-shots/${n}.png`, fullPage: true });
async function session(user, mobile = false, pw = 'password123') {
  const browser = await launch(); // one browser (fresh profile) per user
  await browser.defaultBrowserContext().overridePermissions(URL, ['geolocation']);
  const page = await browser.newPage();
  await page.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { width: 1100, height: 900 });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${user}] console error: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${user}] PAGE ERROR: ${e.message}`));
  await page.goto(URL);
  await page.type('#u', user); await page.type('#p', pw);
  await click(page, 'Sign in'); await page.waitForSelector('nav.tabs, #cur');
  return page;
}
let n = 0;
const step = async (name, fn, page) => {
  try { await fn(); console.log('PASS', name); }
  catch (e) { console.log('FAIL', name, '->', e.message.split('\n')[0]); if (page) await shot(page, `fail-${++n}`).catch(() => {}); }
};

// ---------- agent plans ----------
const agent = await session('agent1');
await step('agent: plan trip for AA-1001', async () => {
  await agent.waitForSelector('#q1-1');
  await agent.type('#q1-1', '50'); await agent.type('#q1-2', '30');
  await click(agent, 'Create trip');
  await agent.waitForSelector('tr.clickable'); await shot(agent, '1-agent-trips');
}, agent);

// ---------- warehouse loads ----------
const wh = await session('warehouse1');
await step('warehouse: record actual loading (48 / 30)', async () => {
  await wh.waitForSelector('#l1-1');
  await wh.type('#l1-1', '48'); await wh.type('#l1-2', '30');
  await click(wh, 'Record loading'); await waitText(wh, 'Loading recorded.'); await shot(wh, '2-warehouse');
}, wh);

// ---------- cashier (mobile) ----------
const c = await session('cashier1', true);
await step('cashier: sees trip and loaded stock', async () => { await waitText(c, 'Log a sale'); const t = await body(c); if (!t.includes('AA-1001') || !t.includes('48')) throw new Error('trip/stock missing'); await shot(c, '3-cashier-home'); }, c);
await step('cashier: online sale syncs and shows total', async () => {
  await c.select('#beer', '1'); await c.type('#doz', '10'); await c.type('#cust', 'Dawit Yirgalem Hotel');
  await click(c, 'Save sale'); await waitText(c, 'Saved:'); await waitText(c, '7,800.00');
}, c);
await step('service worker ready', async () => { await c.evaluate(() => navigator.serviceWorker.ready.then(() => true)); }, c);
await step('cashier: OFFLINE sale is queued with "pending sync"', async () => {
  await c.setOfflineMode(true);
  await c.select('#beer', '2'); await c.type('#doz', '5'); await c.select('#pay', 'bank_transfer'); await c.type('#cust', 'dawit yirgalem hotel');
  await click(c, 'Save sale'); await waitText(c, 'pending sync'); await shot(c, '4-cashier-offline');
}, c);
await step('cashier: expense saved offline too', async () => {
  await c.type('#eamt', '150'); await c.type('#edesc', 'City entry fee'); await click(c, 'Save expense'); await waitText(c, 'Saved: City entry fee');
}, c);
await step('cashier: RELOAD while offline still opens the app with the queue intact', async () => {
  await c.reload({ waitUntil: 'domcontentloaded' }); await waitText(c, 'pending sync', 20000); await waitText(c, 'AA-1001'); await shot(c, '5-cashier-offline-reload');
}, c);
await step('cashier: back online -> queue drains automatically', async () => {
  await c.setOfflineMode(false);
  await gone(c, 'pending sync', 35000); await waitText(c, '4,600.00');
  await shot(c, '6-cashier-synced');
}, c);
await step('cashier: shift tracking start (geolocation granted)', async () => {
  await c.setGeolocation({ latitude: 9.03, longitude: 38.74, accuracy: 10 });
  await click(c, 'Start shift'); await waitText(c, 'tracking'); await new Promise((r) => setTimeout(r, 3000));
}, c);
await step('cashier: close the day', async () => {
  await c.type('#ret1', '36'); await c.type('#ret2', '24'); await c.type('#cash', '7500'); await c.type('#bank', '4600');
  await click(c, 'Close day'); await waitText(c, 'Day closed.'); await shot(c, '7-cashier-closed');
}, c);
await step('cashier: end shift', async () => { await click(c, 'End shift'); await waitText(c, 'Shift ended.'); }, c);

// ---------- agent reconciles ----------
await step('agent: reconciliation page shows mismatch with exact figures', async () => {
  await agent.goto(URL + '/trips/1'); await waitText(agent, 'Money check');
  const t = await body(agent);
  for (const s of ['12,400.00', '12,250.00', '150.00', 'mismatch']) if (!t.includes(s)) throw new Error('missing ' + s);
  await shot(agent, '8-agent-reconcile');
}, agent);
await step('agent: verify expense, give reason, reconcile', async () => {
  await click(agent, 'Receipt OK'); await waitText(agent, 'verified');
  await agent.type('input[list=reasons]', 'Cash shortage');
  await click(agent, 'Record discrepancies and reconcile'); await waitText(agent, 'Recorded discrepancies'); await shot(agent, '9-agent-reconciled');
}, agent);
await step('agent: route trail rendered from the phone\'s GPS points', async () => {
  await agent.reload(); await waitText(agent, 'Route trail'); await waitText(agent, 'Cashier Dawit'); const t = await body(agent); if (!/1 point/.test(t) || !t.includes('Only one location point')) throw new Error('expected the single-point message');
}, agent);

// ---------- management ----------
const mg = await session('mgmt1');
for (const [path, expect] of [['/', 'Fleet today'], ['/trips', 'AA-1001'], ['/beers', 'Dashen Beer'], ['/promotions', 'Promotions'], ['/customers', 'Merge…'], ['/discrepancies', 'Cash shortage'], ['/permissions', 'Agent Abebe'], ['/audit', 'trip.reconcile'], ['/restock', 'restock']]) {
  await step(`management: ${path} renders "${expect}"`, async () => { await mg.goto(URL + path); await waitText(mg, expect, 10000); }, mg);
}
await mg.goto(URL + '/'); await waitText(mg, 'Fleet today'); await shot(mg, '10-mgmt-dashboard');


// ---------- security features ----------
mg.on('dialog', (d) => d.accept());
const rowClick = (page, username, text) => page.evaluate((u, t) => { const r = document.querySelector(`tr[data-user="${u}"]`); const b = [...r.querySelectorAll('button')].find((x) => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, username, text).then((ok) => { if (!ok) throw new Error(`no "${text}" button for ${username}`); });
let tempPw = '';
await step('security: session cookie is httpOnly and no token is stored by scripts', async () => {
  const hasToken = await agent.evaluate(() => document.cookie.includes('dt_token') || localStorage.getItem('token') !== null);
  if (hasToken) throw new Error('token readable from page scripts');
  const cookies = await agent.cookies(); const c = cookies.find((x) => x.name === 'dt_token');
  if (!c || !c.httpOnly || c.sameSite !== 'Strict') throw new Error('cookie flags wrong: ' + JSON.stringify(c));
}, agent);
await step('management: reset cashier2 password -> temporary password shown once', async () => {
  await mg.goto(URL + '/users'); await mg.waitForSelector('tr[data-user="cashier2"]');
  await rowClick(mg, 'cashier2', 'Reset password'); await waitText(mg, 'Temporary password for cashier2');
  tempPw = await mg.evaluate(() => document.querySelector('.banner code').textContent.trim());
  if (tempPw.length < 10) throw new Error('temp password too short');
  await shot(mg, '11-users-reset');
}, mg);
await step('cashier2: temporary password forces a new one before anything else', async () => {
  const c2 = await session('cashier2', true, tempPw);
  await waitText(c2, 'Choose a new password');
  if ((await body(c2)).includes('Log a sale')) throw new Error('app reachable before changing password');
  await c2.type('#cur', tempPw); await c2.type('#new', 'Brand-New-Pass-42'); await c2.type('#conf', 'Brand-New-Pass-42');
  await shot(c2, '12-forced-change');
  await click(c2, 'Change password'); await c2.waitForSelector('nav.tabs'); await waitText(c2, 'Today');
}, mg);
await step('management: deactivate agent1 -> their open session ends on next request', async () => {
  await mg.goto(URL + '/users'); await mg.waitForSelector('tr[data-user="agent1"]');
  await rowClick(mg, 'agent1', 'Deactivate'); await waitText(mg, 'inactive');
  await agent.goto(URL + '/trips/1'); await agent.waitForSelector('#u', { timeout: 10000 }); // back at the sign-in screen
  await shot(agent, '13-agent-signed-out');
}, agent);

console.log('\n--- console/page problems ---'); console.log(problems.length ? [...new Set(problems)].join('\n') : 'none');
for (const b of browsers) await b.close();
