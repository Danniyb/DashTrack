// Real-browser pass (Playwright, Chromium) over the main daily flow of the
// Route Sales and Cash Reconciliation System for Dashen Brewery Company.
//
//   agent plans -> agent changes plan -> FSR plans -> warehouse loads -> plan locked
//   -> cashier sells online and OFFLINE (reload while offline) -> expense -> closes day
//   -> agent reconciles -> FSR sees confirmed sales only, no money -> FSR records feedback OFFLINE
//   -> agent marks it handled -> FSR sees "handled" -> management dashboard and every screen
//   -> System Admin screens -> accessibility and phone-layout checks.
//
// Needs: API on a freshly seeded TEST database, and the built app served by `vite preview` on :4173.
// Browser: Playwright's Chromium (`npx playwright install chromium`) or set CHROME_PATH to an installed Chrome.
import { chromium } from 'playwright';
import fs from 'fs';

const URL = process.env.APP_URL ?? 'http://localhost:4173';
const SHOTS = new globalThis.URL('./e2e-shots/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const problems = [];
const results = [];
let failCount = 0;

async function session(user, { mobile = false } = {}) {
  const ctx = await browser.newContext({
    baseURL: URL,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
    permissions: ['geolocation'], geolocation: { latitude: 9.0108, longitude: 38.7613 },
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) problems.push(`[${user}] console error: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${user}] page error: ${e.message}`));
  await page.goto('/');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('header.topbar').waitFor();
  return { ctx, page };
}
async function step(name, page, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) {
    failCount++; results.push(['FAIL', name]);
    console.log('FAIL', name, '->', String(e.message).split('\n')[0]);
    if (page) await page.screenshot({ path: `${SHOTS}fail-${failCount}.png`, fullPage: true }).catch(() => {});
  }
}
const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
const text = (page) => page.locator('body').innerText();
const mainText = (page) => page.locator('main').innerText(); // screen content (the app name itself contains "Cash")
const swReady = (page) => page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 });
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Clicks a sidebar entry by its label; on a phone the sidebar is a drawer, so open it first. */
async function tab(page, name) {
  const link = page.getByRole('navigation', { name: 'Main' }).locator('a.nav-item').filter({ has: page.locator('span', { hasText: new RegExp(`^${esc(name)}$`) }) });
  // wait until the drawer has finished sliding (fully open or fully closed) before deciding
  await page.waitForFunction(() => { const r = document.querySelector('#sidebar').getBoundingClientRect(); return r.x >= 0 || r.right <= 0; });
  const onScreen = () => page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().x >= 0);
  if (!(await onScreen())) { await page.getByRole('button', { name: 'Menu', exact: true }).click(); await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().x >= 0); }
  await link.click();
}
const navLabels = (page) => page.getByRole('navigation', { name: 'Main' }).locator('a.nav-item > span:not(.nav-count)').allInnerTexts();
const MONEY = /cash|deposit|bank transfer|expense|mismatch|discrepanc|difference|settlement/i;

// ---------- 1. Agent plans, then changes the plan (FR-07, FR-08) ----------
const { page: agent } = await session('agent1');
await step('agent: plans a trip for AA-1001 (50 / 30)', agent, async () => {
  await agent.locator('#q1-1').fill('50');
  await agent.locator('#q1-2').fill('30');
  await agent.getByRole('button', { name: 'Create trip' }).first().click();
  await agent.getByRole('link', { name: 'AA-1001' }).waitFor();
  await shot(agent, '01-agent-trips');
});
await step('agent: changes the plan before loading (48 / 30 / 5)', agent, async () => {
  await agent.getByRole('link', { name: 'AA-1001' }).click();
  await agent.getByRole('button', { name: 'Change plan' }).click();
  await agent.locator('#q1-1').fill('48');
  await agent.locator('#q1-3').fill('5');
  await agent.getByRole('button', { name: 'Save changes' }).click();
  await agent.getByText(/plan changed by Agent Abebe/).waitFor();
  await shot(agent, '02-agent-plan-changed');
});

// ---------- 2. FSR plans another vehicle (FR-07) ----------
const { ctx: fsrCtx, page: fsr } = await session('fsr1', { mobile: true });
await step('FSR: plans a trip for AA-1002', fsr, async () => {
  await tab(fsr, 'Plan trips');
  await fsr.locator('#q2-3').fill('20');
  await fsr.getByRole('button', { name: 'Create trip' }).click();
  await fsr.getByRole('cell', { name: 'AA-1002' }).waitFor();
  await shot(fsr, '03-fsr-plan');
});
await step('agent: sees the FSR plan in the trip list', agent, async () => {
  await tab(agent, 'Trips');
  await agent.getByText('FSR plan').waitFor();
});

// ---------- 3. Warehouse loads both; the plan locks (FR-09, FR-08) ----------
const { page: wh } = await session('warehouse1', { mobile: true });
await step('warehouse: records actual loading (AA-1001: 48 / 30 / 5, AA-1002: 20)', wh, async () => {
  await wh.locator('#l1-1').fill('48');
  await wh.locator('#l1-2').fill('30');
  await wh.locator('#l1-3').fill('5');
  await wh.getByRole('button', { name: 'Record loading' }).first().click();
  await wh.getByText('Loading recorded.').waitFor();
  await wh.locator('#l2-3').fill('20');
  await wh.getByRole('button', { name: 'Record loading' }).click();
  await wh.getByText('Loading recorded.').first().waitFor();
  const t = await text(wh);
  if (/cash deposited/i.test(t)) throw new Error('warehouse screen shows money');
  await shot(wh, '04-warehouse');
});
await step('agent: plan is locked after loading', agent, async () => {
  await agent.getByRole('link', { name: 'AA-1001' }).click();
  await agent.getByText('The plan is locked because the loading has been recorded.').waitFor();
  if (await agent.getByRole('button', { name: 'Change plan' }).count()) throw new Error('Change plan still offered');
});

// ---------- 4. Cashier sells online and offline (FR-11, FR-14, FR-15, NFR-11, NFR-13) ----------
const { ctx: cCtx, page: c } = await session('cashier1', { mobile: true });
await step('cashier: sees the loaded trip', c, async () => {
  await c.getByRole('heading', { name: 'Log a sale' }).waitFor();
  const t = await text(c);
  if (!t.includes('AA-1001')) throw new Error('trip missing');
  await shot(c, '05-cashier-home');
});
await step('cashier: online sale syncs and the total shows', c, async () => {
  await c.locator('#beer').selectOption('1');
  await c.locator('#doz').fill('10');
  await c.locator('#cust').fill('Dawit Yirgalem Hotel');
  await c.getByRole('button', { name: 'Save sale' }).click();
  await c.getByText('Saved:').waitFor();
  await c.getByText('7,800.00').first().waitFor();
  await c.getByText('All synced').waitFor();
});
await step('cashier: offline sale is kept with a "pending sync" indicator', c, async () => {
  await swReady(c);
  await cCtx.setOffline(true);
  await c.locator('#beer').selectOption('2');
  await c.locator('#doz').fill('5');
  await c.locator('#cust').fill('Ghion Hotel');
  await c.locator('#pay').selectOption('bank_transfer');
  await c.getByRole('button', { name: 'Save sale' }).click();
  await c.getByText(/Offline · 1 waiting to sync/).waitFor();
  await shot(c, '06-cashier-offline');
});
await step('cashier: reload while offline still opens the app with the pending entry', c, async () => {
  await c.reload();
  await c.getByText(/Offline · 1 waiting to sync/).waitFor();
  await c.getByText('pending sync').first().waitFor();
});
await step('cashier: back online, the entry syncs once (no duplicate)', c, async () => {
  await cCtx.setOffline(false);
  await c.evaluate(() => window.dispatchEvent(new Event('online')));
  await c.getByText('All synced').waitFor({ timeout: 30000 });
  await c.reload();
  await c.getByText('12,400.00').first().waitFor(); // 10 x 780 + 5 x 920
});
await step('cashier: logs an expense and closes the day', c, async () => {
  await c.locator('#eamt').fill('150');
  await c.locator('#edesc').fill('City entry fee');
  await c.getByRole('button', { name: 'Save expense' }).click();
  await c.getByText('All synced').waitFor();
  await c.locator('#ret1').fill('38');
  await c.locator('#ret2').fill('25');
  await c.locator('#ret3').fill('5');
  await c.locator('#cash').fill('7500');
  await c.locator('#bank').fill('4600');
  await c.getByRole('button', { name: 'Close day' }).click();
  await c.getByText('Day closed.').waitFor();
  await shot(c, '07-cashier-closed');
});

// ---------- 5. Agent reconciles (FR-23..FR-25) ----------
await step('agent: sees both checks and reconciles with a reason', agent, async () => {
  await agent.reload();
  await agent.getByText('Money check').waitFor();
  await agent.getByText('150.00').first().waitFor(); // difference 12,400 - (7,500 + 4,600 + 150)
  await agent.locator('input[list="reasons"]').first().fill('Cash shortage');
  await agent.getByRole('button', { name: 'Record discrepancies and reconcile' }).click();
  await agent.getByRole('button', { name: 'Yes, reconcile' }).click();
  await agent.getByText('Reconciled.').waitFor();
  await shot(agent, '08-agent-reconciled');
});

// ---------- 6. FSR sees confirmed sales only, never money (FR-37, FR-38, NFR-04) ----------
await step('FSR: sees AA-1001 (confirmed) but not AA-1002 (not confirmed)', fsr, async () => {
  await tab(fsr, 'Confirmed sales');
  await fsr.getByRole('cell', { name: 'AA-1001' }).waitFor();
  if (await fsr.getByRole('cell', { name: 'AA-1002' }).count()) throw new Error('unconfirmed trip visible');
});
await step('FSR: trip detail shows sales by beer, customer and line, with no money fields', fsr, async () => {
  await fsr.getByRole('link').filter({ hasText: /^\d{4}-\d{2}-\d{2}$/ }).first().click();
  await fsr.getByRole('heading', { name: 'By beer type' }).waitFor();
  const t = await mainText(fsr);
  if (!t.includes('Dawit Yirgalem Hotel') || !t.includes('12,400.00')) throw new Error('sales missing');
  if (MONEY.test(t)) throw new Error(`money word on FSR screen: ${t.match(MONEY)[0]}`);
  await shot(fsr, '09-fsr-trip');
});
await step('FSR: rankings show confirmed trips and no money fields', fsr, async () => {
  await tab(fsr, 'Rankings');
  await fsr.getByRole('heading', { name: 'Vehicles by sales value' }).waitFor();
  const t = await mainText(fsr);
  if (!t.includes('AA-1001') || MONEY.test(t)) throw new Error('rankings wrong');
});

// ---------- 7. FSR records feedback offline (FR-45..FR-47) ----------
await step('FSR: records feedback offline, it survives a reload and syncs once online', fsr, async () => {
  await tab(fsr, 'Customer feedback');
  await swReady(fsr);
  await fsrCtx.setOffline(true);
  await fsr.locator('#fb-cust').fill('Ghion Hotel');
  await fsr.getByText('Stock-out', { exact: true }).click();
  await fsr.locator('#fb-comment').fill('Ran out of Dashen Premium on Saturday night');
  await fsr.getByRole('button', { name: 'Save feedback' }).click();
  await fsr.getByText(/Offline · 1 waiting to sync/).waitFor();
  await fsr.reload();
  await fsr.getByText('waiting to sync').first().waitFor();
  await shot(fsr, '10-fsr-feedback-offline');
  await fsrCtx.setOffline(false);
  await fsr.evaluate(() => window.dispatchEvent(new Event('online')));
  await fsr.getByText('All synced').waitFor({ timeout: 30000 });
  await fsr.reload();
  await fsr.getByRole('cell', { name: /Ran out of Dashen Premium/ }).waitFor();
  await fsr.getByText('new', { exact: true }).first().waitFor();
});
await step('FSR: form shows validation messages', fsr, async () => {
  await fsr.getByRole('button', { name: 'Save feedback' }).click();
  await fsr.getByText('Enter the customer name.').waitFor();
  await fsr.getByText('Choose a type.').waitFor();
});

// ---------- 8. Agent marks feedback handled (FR-48, FR-49) ----------
await step('agent: reads the feedback and marks it handled', agent, async () => {
  await tab(agent, 'Customer feedback');
  await agent.getByText('Ran out of Dashen Premium on Saturday night').waitFor();
  await agent.getByRole('button', { name: 'Mark handled' }).click();
  await agent.getByText('Marked as handled.').waitFor();
  await shot(agent, '11-agent-feedback');
});
await step('FSR: sees the feedback as handled, with who and when', fsr, async () => {
  await fsr.reload();
  await fsr.getByText('handled', { exact: true }).first().waitFor();
  await fsr.getByText(/by Agent Abebe/).waitFor();
});

// ---------- 9. Management dashboard and every screen ----------
const { page: mg } = await session('mgmt1');
await step('management: dashboard shows the fleet and rankings', mg, async () => {
  await mg.getByRole('heading', { name: 'Fleet today' }).waitFor();
  await mg.getByText('AA-1001').first().waitFor();
  await mg.getByRole('heading', { name: 'Rankings' }).waitFor();
  await shot(mg, '12-management-dashboard');
});
await step('management: every screen opens without errors', mg, async () => {
  const before = problems.length;
  for (const name of ['Trips', 'Restock', 'Customer feedback', 'Customers', 'Discrepancies', 'Beers & prices', 'Promotions', 'Users & vehicles', 'Agent privileges', 'Audit log', 'Dashboard']) {
    await tab(mg, name);
    await mg.waitForLoadState('networkidle');
    if (await mg.locator('.msg.error').count()) throw new Error(`error on ${name}: ${await mg.locator('.msg.error').first().innerText()}`);
    const h1 = await mg.locator('main h1').innerText();
    const crumb = await mg.locator('.crumb').innerText();
    if (!crumb.includes(h1)) throw new Error(`top bar does not name the screen on ${name}: ${crumb}`);
  }
  if (problems.length > before) throw new Error(problems.slice(before).join(' | '));
});
await step('management: sidebar is grouped and fits on a laptop screen without scrolling', mg, async () => {
  const groups = await mg.locator('.nav-group-label').allInnerTexts();
  if (groups.map((g) => g.toLowerCase()).join('|') !== 'overview|operations|sales & customers|catalog|administration') throw new Error(`groups: ${groups.join(', ')}`);
  await mg.setViewportSize({ width: 1366, height: 768 });
  const over = await mg.locator('#sidebar nav').evaluate((n) => n.scrollHeight - n.clientHeight);
  if (over > 0) throw new Error(`sidebar needs ${over}px of scrolling at 1366x768`);
  await mg.setViewportSize({ width: 1200, height: 900 });
});
await step('management: account and sign-out live in the user menu dropdown', mg, async () => {
  if ((await navLabels(mg)).includes('Account')) throw new Error('Account still in the sidebar');
  await mg.locator('.user-btn').click();
  await mg.getByRole('menu').waitFor();
  await mg.getByRole('menuitem', { name: 'Sign out' }).waitFor();
  await mg.keyboard.press('Escape');
  if (await mg.getByRole('menu').count()) throw new Error('menu did not close on Escape');
  await mg.locator('.user-btn').click();
  await mg.getByRole('menuitem', { name: /Account and password/ }).click();
  await mg.getByRole('heading', { name: 'Change password' }).waitFor();
  if (await mg.getByRole('menu').count()) throw new Error('menu did not close after choosing');
  await shot(mg, '12b-management-account');
});

// ---------- 10. System Admin ----------
const { page: adm } = await session('admin1');
await step('admin: sees only users, vehicles and system screens', adm, async () => {
  const tabs = await navLabels(adm);
  if (tabs.join('|') !== 'Users & vehicles|System') throw new Error(`tabs: ${tabs.join(', ')}`);
  await adm.getByRole('heading', { name: 'Users and sessions' }).waitFor();
  await tab(adm, 'System');
  await adm.getByText('004_fsr_feedback_admin').waitFor();
  await adm.goto('/trips/1');
  await adm.getByRole('heading', { name: 'Users and sessions' }).waitFor(); // other roles' screens are not reachable
  await shot(adm, '13-admin');
});

// ---------- 11. Accessibility and phone layout ----------
await step('accessibility: every form control has a label; skip link and page titles exist', c, async () => {
  for (const [who, page] of [['cashier', c], ['fsr', fsr], ['management', mg], ['admin', adm]]) {
    const unlabeled = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
      .filter((el) => el.type !== 'hidden' && !el.labels?.length && !el.getAttribute('aria-label') && !el.closest('label')).map((el) => el.id || el.name || el.outerHTML.slice(0, 60)));
    if (unlabeled.length) throw new Error(`${who}: unlabeled controls ${unlabeled.join(', ')}`);
    if (!(await page.locator('.skip-link').count())) throw new Error(`${who}: no skip link`);
    if (!(await page.title()).includes('Route Sales and Cash Reconciliation System')) throw new Error(`${who}: page title`);
  }
});
await step('accessibility: keyboard can reach the main navigation and sign-in works with Enter', c, async () => {
  const { page: k } = await (async () => { const ctx = await browser.newContext({ baseURL: URL }); return { page: await ctx.newPage() }; })();
  await k.goto('/');
  await k.keyboard.press('Tab');
  await k.keyboard.type('mgmt1');
  await k.keyboard.press('Tab');
  await k.keyboard.type('password123');
  await k.keyboard.press('Enter');
  await k.locator('header.topbar').waitFor();
  await k.keyboard.press('Tab');
  if ((await k.evaluate(() => document.activeElement?.className)) !== 'skip-link') throw new Error('first Tab is not the skip link');
});
await step('phone layout: no horizontal page overflow on cashier, FSR and warehouse screens', c, async () => {
  for (const [who, page] of [['cashier', c], ['fsr', fsr], ['warehouse', wh]]) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 1) throw new Error(`${who}: page is ${over}px wider than the phone`);
  }
});
await step('phone layout: sidebar is a drawer that opens from Menu and closes with Escape', c, async () => {
  for (const [who, page] of [['cashier', c], ['fsr', fsr]]) {
    const vw = page.viewportSize().width;
    if (vw > 960) continue;
    if (await page.locator('#sidebar nav').isVisible() && (await page.locator('#sidebar').boundingBox()).x >= 0) throw new Error(`${who}: sidebar visible before opening`);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().x >= 0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().right <= 0);
  }
  await shot(c, '14-phone-cashier');
});
await step('brand: "DashTrack" appears nowhere in the app', mg, async () => {
  for (const page of [c, fsr, mg, adm, wh]) if (/dashtrack/i.test(await page.content())) throw new Error('old name found');
  const manifest = await (await fetch(`${URL}/manifest.webmanifest`)).json();
  if (manifest.name !== 'Route Sales and Cash Reconciliation System') throw new Error('manifest name');
});

await browser.close();
console.log('\n' + results.filter((r) => r[0] === 'PASS').length + ' passed, ' + failCount + ' failed');
if (problems.length) console.log('Browser console problems:\n - ' + [...new Set(problems)].join('\n - '));
process.exit(failCount || problems.length ? 1 : 0);
