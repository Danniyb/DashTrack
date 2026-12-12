# DashTrack — MVP

Route-sales digitisation for a beverage fleet: sales logging, reconciliation, restocking, analytics.

**Stack:** Node.js + TypeScript (Express 5, Zod, JWT) · React 18 PWA (Vite, IndexedDB via `idb`) · MySQL / MariaDB

## Run it

```bash
docker compose up -d                 # MariaDB (or point backend/.env at your own MySQL)
cd backend
cp .env.example .env
npm install
npm run db:migrate                   # creates tables
npm run db:seed                      # demo users, vehicles, beers, depot stock
npm run dev                          # API on :4000

cd ../frontend
npm install
npm run dev                          # app on :5173 (proxies /api to :4000)
```

Agents start with **no** privileges: sign in as `mgmt1` → *Agent permissions* to grant `agent1` price/beer rights.

Demo logins (password `password123`): `cashier1`, `cashier2`, `agent1`, `warehouse1`, `mgmt1`, `mgmt2`.

Try the daily flow: **agent1** plans a trip → **warehouse1** records loading → **cashier1** logs sales/expenses (try airplane mode) and closes the day → **agent1** reviews the money/stock checks and reconciles → **mgmt1** sees the dashboard and audit log.

## Tests

```bash
cd backend && npm test        # 19 integration tests against a separate `dashtrack_test` database
```
The suite wipes and reseeds `dashtrack_test` (it refuses any database whose name doesn't end in `_test`). With the provided `docker-compose.yml` that database is created for you; otherwise create it and grant the app user access. It covers role guards, login lockout, idempotent sync, price freezing, both reconciliation checks (with exact figures), discrepancy history, permissions, promotions (window/cancel/backdated), customer merge, the restock chain and shift tracking. `npm run typecheck` checks the backend including tests.

### Real-browser pass

`e2e/browser-pass.mjs` drives the built PWA in headless Chromium: agent plans → warehouse loads → mobile cashier sells (online, then **offline**, reloads while offline, reconnects), logs an expense, tracks GPS, closes the day → agent reconciles → management opens every screen. It found and fixed three real bugs (client/server "today" mismatch, a reason field losing focus on every keystroke, a mobile table overflowing).
```bash
# terminals: API on the test DB (DB_NAME=dashtrack_test npm run dev), `npm run build && npx vite preview --port 4173` in frontend/
cd e2e && npm install && npm run pass       # run against a freshly reseeded test DB
```
It needs a reset database each run (the day can only be planned once per vehicle), and prints PASS/FAIL per step with screenshots in `e2e/e2e-shots/`.

## Deploy (Docker, HTTPS)

```bash
cp .env.prod.example .env.prod        # set DB passwords, JWT_SECRET (openssl rand -hex 32), SITE_ADDRESS=your.domain
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build

# there is no public sign-up: create the first accounts from the command line
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- user boss management "Full Name"
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- user abebe agent "Agent Abebe"
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- vehicle AA-1001 abebe
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- user dawit cashier "Cashier Dawit" AA-1001
```
Passwords are generated and shown once (or set `PASSWORD=...`). The API applies the schema on every start. Do **not** run `db:seed` in production. Back up with `docker compose ... exec db mariadb-dump -uroot -p dashtrack > backup.sql`.
Security in place: bcrypt passwords; sessions in an **httpOnly, SameSite=Strict cookie** (no token in `localStorage`; the cookie is `Secure` automatically behind HTTPS); every request re-checks the user in the database (role, vehicle, active, session version), so deactivating someone, changing their role, changing a password or **Revoke sessions** takes effect on their very next action; cross-site state-changing requests are refused; JWT secret required in production; role + per-agent permission checks on every route; login lockout (10 failures / 15 min); audit log of user/permission changes.
Account handling: everyone has an **Account** tab to change their password (this also signs out their other devices). Management has a **Users** screen to deactivate/reactivate users, revoke sessions, and issue a one-time temporary password (the user must replace it at next sign-in). Accounts created by `npm run admin` with a generated password also have to be changed at first sign-in. Creating users and vehicles is still done with `npm run admin`.

## What's in the MVP (Core v1)

| Design section | Status |
|---|---|
| Roles & backend-enforced role guards | ✅ |
| 4.1 Sales logging, offline queue, idempotent sync, "pending sync" indicator | ✅ |
| 4.2 Versioned prices, promotions (time-windowed price, frozen on each sale), beer types deactivate-not-delete | ✅ |
| 4.3 Money reconciliation | ✅ |
| 4.4 Stock reconciliation (warehouse-recorded loaded qty vs sold + returned) | ✅ |
| 4.5 Expenses, receipt verify/flag, non-blocking anomaly threshold | ✅ (`EXPENSE_FLAG_THRESHOLD` env) |
| 4.6 Customers: created on first sale, autocomplete, agent merge of duplicates (deactivate + redirect, never delete) | ✅ |
| 4.7 Restock chain with full status trail, received-vs-ordered check | ✅ |
| 4.10 Analytics: best customers / beer / vehicle, week/month/all; agent → management highlight | ✅ In-app snapshot + note. Real SMS needs a gateway (e.g. a local Ethiopian provider): hook it into `routes/highlights.ts` after the INSERT |
| 4.12 Discrepancy reasons, permanent filterable history | ✅ |
| 4.8 Configurable agent permissions + audit log | ✅ Management toggles `price.change`, `beer_type.manage`, `promotion.manage`, `customer.merge` per agent (checked in the UI and on every request); grants, price/beer/promotion changes, merges and reconciliations are audited |
| 4.9 GPS shift tracking | ✅ Start/End Shift, 30 s fixes buffered in IndexedDB, route trail + distance for agent/management. Browsers only report location while the app is open on screen; background tracking would need a native wrapper |
| 4.13 Payroll | ⏳ future (design questions still open) |

## Notes on promotions and merging

- Pricing rule (`services/pricing.ts`): a running promotion beats the base price; the result is frozen on the sale with the promotion id. Offline sales synced late are priced by when they were *made*, so a promotion cancelled afterwards still applies to sales made before the cancellation.
- Merging moves the duplicate's sales to the surviving customer, deactivates the duplicate (`merged_into_id`), and redirects any future sale typed under the old name.
- Upgrading an older database: just run `npm run db:migrate` again (adds new tables and columns).

## Layout

```
backend/sql/schema.sql         all tables (append-only prices, nothing hard-deleted)
backend/src/routes/*           auth, catalog, trips, sales(+expenses), restock, analytics/reports
backend/src/services/          reconcile.ts (the two checks), access.ts (who can see which trip)
frontend/src/offline.ts        IndexedDB outbox + auto-sync
frontend/src/pages/*           one screen group per role
```

## Design decisions worth knowing

- **Flags never block.** Negative depot stock, mismatched restock, unexplained discrepancies are all recorded and surfaced.
- **Server decides the price** using the price in force at the sale's timestamp, so late-synced offline sales are priced correctly.
- **Day close requires online** and waits for the outbox to drain, so totals are complete.
- Store DATETIMEs in **UTC** (run the DB server in UTC); "today" uses `APP_TIMEZONE` (default Africa/Addis_Ababa).
- Serve over **HTTPS** in production (service workers and installability need it). Replace `public/icon.svg` with 192/512 PNGs for broad Android install support.
- Change `JWT_SECRET` and the demo passwords before any real use.
