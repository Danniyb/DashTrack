# Route Sales and Cash Reconciliation System for Dashen Brewery Company

A web application (installable on phones) for a distributor company of Dashen Brewery Company. It records route sales and expenses (also offline), checks each vehicle's day with two independent checks (money and stock), runs the restocking chain, and gives management, the agent and Dashen's Fabrica Sales Representative (FSR) the reports each of them is allowed to see.

**Stack:** TypeScript · React 18 + Vite PWA (service worker, IndexedDB offline outbox) · Node.js 22 + Express 5 + Zod · MariaDB 11 / MySQL 8 · JWT in an httpOnly cookie, bcrypt · Docker Compose · Caddy (HTTPS).

Version 1.0. Everything that changed from the previous version, including new tables, columns, endpoints and screens, is in [CHANGES.md](CHANGES.md).

---

## 1. Run it on a Mac (development)

You need Docker Desktop (running) and Node.js 20 or 22 (`node -v`). Install Node from https://nodejs.org if needed.

```bash
cd ~/Downloads && unzip Route_Sales_Cash_Reconciliation_v1.0.zip && cd route-sales-reconciliation
docker compose up -d --wait          # MariaDB on port 3306, plus the test database
```

**Terminal 1: API**
```bash
cd backend
cp .env.example .env
npm install
npm run db:migrate                   # creates or upgrades all tables (safe to repeat)
npm run db:seed                      # demo users, vehicles, beer types, depot stock
npm run dev                          # API on http://localhost:4000
```

**Terminal 2: web app**
```bash
cd frontend
npm install
npm run dev                          # app on http://localhost:5173
```

Open **http://localhost:5173**.

Stop: `Ctrl+C` in both terminals, then `docker compose down` (add `-v` to also delete the database).

> The database is now called `route_sales`. `docker compose up` creates it in a new Docker volume, so the first run starts empty: run `db:migrate` and `db:seed` as shown. If port 3306 is busy, stop the old database container first (`docker ps`, then `docker stop <name>`).

### Demo logins (password `password123` for all)

| Username | Role | Start here |
|---|---|---|
| `cashier1` | Cashier on vehicle AA-1001 | Today: sales, expenses, shift, end of day |
| `cashier2` | Cashier on vehicle AA-1002 | |
| `warehouse1` | Warehouse man | Loading, depot stock, restock |
| `agent1` | Agent supervising AA-1001 and AA-1002 | Trips, trip detail and reconciliation, feedback |
| `mgmt1`, `mgmt2` | Management | Dashboard, users and vehicles, agent privileges, audit log |
| `fsr1` | FSR (Fabrica Sales Representative, Dashen Brewery Company) | Confirmed sales, rankings, plan trips, feedback |
| `admin1` | System Admin (technical: users, vehicles, system; no financial data) | Users and vehicles, system |

Agents start with no extra privileges. Sign in as `mgmt1` → **Agent privileges** to grant `agent1` price, beer type, promotion, merge, employee or vehicle rights.

### Try the daily flow by hand

1. **agent1** → Trips: plan AA-1001 (for example 50 Dashen Beer, 30 Dashen Premium). Open the trip and press **Change plan** to edit it.
2. **fsr1** → Plan trips: plan AA-1002. **agent1** sees it marked "FSR plan" and can change it.
3. **warehouse1** → Loading: record what was actually loaded. **agent1** now sees "The plan is locked".
4. **cashier1** (use a phone or the browser's phone mode): log a sale. Turn the network off (DevTools → Network → Offline), log another sale, reload the page: it is still there with "waiting to sync". Turn the network on: it syncs once. Log an expense, then **Close day**.
5. **agent1** → the trip: check the money and stock checks, mark the expenses, give a reason for any mismatch, **reconcile**.
6. **fsr1** → Confirmed sales: the trip now appears, with sales by beer type, customer and vehicle, and no money figures. AA-1002 (not reconciled) does not appear.
7. **fsr1** → Feedback: go offline, record feedback, reload, go online: it syncs.
8. **agent1** or **mgmt1** → Feedback: **Mark handled**. **fsr1** sees "handled", with who and when.
9. **mgmt1** → Dashboard, Users and vehicles, Audit log. **admin1** → Users and vehicles, System.

---

## 2. Tests

### Backend: typecheck and integration tests

```bash
cd backend
npm run typecheck        # TypeScript, including the tests
npm test                 # 127 tests against the separate route_sales_test database
```

The test suite wipes and reseeds `route_sales_test` (it refuses any database whose name does not end in `_test`). `docker compose up` creates that database for you. The tests cover:

- every business rule: price in force and frozen on each sale, both reconciliation checks with exact figures, discrepancy history, duplicate-safe sync, restock chain, promotions, customer merge, shifts;
- the FSR: confirmed trips only, **no money field in any FSR response** (every key of every FSR response is scanned), every money endpoint refused;
- trip plan editing and the lock at loading; feedback recording, duplicate-safe sync and "handled";
- the System Admin role and its limits;
- a **role × route matrix**: 57 route groups × 6 roles + anonymous;
- platform: error format, validation, security headers, no stack traces, pagination, login rate limit, production configuration checks, idempotent migrations.

### Frontend build

```bash
cd frontend
npm run build            # type-check + production build into frontend/dist
```

### Real-browser pass (Playwright)

Runs the whole daily flow above in Chromium, with phone-sized screens for the cashier, FSR and warehouse, including offline entries and reloads while offline, plus accessibility, layout and naming checks. It uses the test database.

```bash
# Terminal 1: API on a freshly reset TEST database
cd backend
npm run db:reset-test                           # wipe and reseed route_sales_test
npm run dev:test-db                             # API on :4000 using route_sales_test

# Terminal 2: built app on port 4173 (forwards /api to :4000)
cd frontend
npm run build && npx vite preview --port 4173

# Terminal 3: the browser pass
cd e2e
npm install
npx playwright install chromium                 # once
npm run pass                                    # PASS/FAIL per step; screenshots in e2e/e2e-shots/
```

Run `npm run db:reset-test` (and restart `dev:test-db`) before each browser pass: a vehicle can have only one trip per day, so the pass needs a fresh database.

---

## 3. Deploy with Docker and HTTPS

On a server with Docker and a domain name pointing to it (ports 80 and 443 open):

```bash
cp .env.prod.example .env.prod
#   set DB_PASSWORD, DB_ROOT_PASSWORD, JWT_SECRET (openssl rand -hex 32), SITE_ADDRESS=your.domain.com
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
```

- **Caddy** serves the app, forwards `/api` to the API, and gets and renews the HTTPS certificate automatically when `SITE_ADDRESS` is a real domain. HTTPS is needed for installing the app on phones and for offline use (NFR-05, NFR-11).
- The API applies database migrations every time it starts.
- The API **refuses to start** in production if `JWT_SECRET` is missing, a default value or shorter than 32 characters, or if `DB_PASSWORD` is a default value.
- Health check: `https://your.domain.com/api/health` (also checks the database).
- Do **not** run `db:seed` in production.

There is no public sign-up. Create the first management (or System Admin) account from the command line, then create everyone else in the app (**Users and vehicles**):

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- user boss management "Full Name"
docker compose --env-file .env.prod -f docker-compose.prod.yml exec api npm run admin -- user sysadmin admin "System Admin"
```

The password is generated and shown once (or set `PASSWORD=...`), and must be changed at first sign-in. The CLI can also add users of any role and vehicles (`npm run admin -- vehicle AA-1001 <agentUsername>`, `npm run admin -- list`) as a backup.

---

## 4. Back up and restore

**Back up** (production stack):
```bash
source .env.prod
docker compose --env-file .env.prod -f docker-compose.prod.yml exec -T db \
  mariadb-dump -uroot -p"$DB_ROOT_PASSWORD" --single-transaction --routines --triggers --databases route_sales \
  > backup-$(date +%Y%m%d-%H%M).sql
```
In development: `docker compose exec -T db mariadb-dump -uroot -proot --single-transaction --databases route_sales > backup.sql`

Keep backups on another machine or in cloud storage, and schedule the command daily (for example with `cron`).

**Restore** (replaces the current data):
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec -T db mariadb -uroot -p"$DB_ROOT_PASSWORD" < backup-20261212-2100.sql
```
In development: `docker compose exec -T db mariadb -uroot -proot < backup.sql`

**Restore test:** `./backup-restore-test.sh` dumps the database, restores the dump into a scratch database, compares the row count and checksum of every table, then drops the scratch database. It prints PASS or FAIL.
```bash
bash backup-restore-test.sh                       # development database (route_sales)
bash backup-restore-test.sh route_sales_test
COMPOSE="docker compose --env-file .env.prod -f docker-compose.prod.yml" ROOT_PW="$DB_ROOT_PASSWORD" bash backup-restore-test.sh
```

---

## 5. Roles and what they can see

| Role | Uses | Can never |
|---|---|---|
| Cashier | Today screen on a phone: sales and expenses (offline too), shift tracking, end of day | See other vehicles |
| Warehouse man | Loading, depot stock, restock requests and receipts | See money |
| Agent | Plans and changes trips (until loading), verifies expenses, reconciles, forwards restock requests, reads and handles feedback, dashboard for his vehicles. Privileged actions only when management grants them | See vehicles he does not supervise |
| Management | Everything in the business, user accounts, agent privileges, audit log | |
| FSR | Confirmed sales (by beer type, customer and vehicle, with dozens, price per dozen and value), rankings, trip planning, customer feedback (offline too) | See cash, deposits, bank transfers, payment methods, expenses or mismatches. **Enforced on the server**: FSR endpoints never read those tables, and every money endpoint answers 403 |
| System Admin | Users (create, role, vehicle, deactivate, reset password, end sessions), vehicles (create, assign agent, deactivate), system information | See any financial or commercial data |

The full list of screens per role is in [CHANGES.md](CHANGES.md), section 6.

## 6. Security in place

- Passwords hashed with bcrypt; sessions in an **httpOnly, SameSite=Strict** cookie (`Secure` behind HTTPS); no token in browser storage.
- Every request re-checks the user in the database (role, vehicle, active, session version): deactivation, role change, password change or **Revoke sessions** apply on the next request.
- Cross-site state-changing requests are refused; security headers on the API and the web server.
- Sign-in: per-user lockout (10 failures in 15 minutes) and a per-device rate limit.
- Zod validation on every request; one error format `{ error, code, details }`; no stack traces sent to clients.
- Role and privilege checks on every route (tested by the role × route matrix).
- Audit log of user, privilege, price, beer type, promotion, merge, plan, reconciliation, feedback and password events (never the password).
- No secrets in the source: `.env` and `.env.prod` are ignored; only examples are included.

## 7. Design decisions

- **Flags never block.** Negative depot stock, mismatched deliveries and unexplained discrepancies are recorded and shown, but never stop the work.
- **The server decides the price** in force at the sale's time and stores it on the sale, so late-synced offline sales are priced correctly and later price changes never alter past sales.
- **Nothing is deleted.** Beer types, vehicles and users are deactivated; duplicate customers are merged.
- **Offline:** sales, expenses and feedback are saved on the device first, with an id made on the device, then sent in the background. Sending the same entry twice never creates a second record. Closing the day needs a connection and waits until nothing is waiting to sync.
- **Time:** dates follow the company's time zone (`APP_TIMEZONE`, Africa/Addis_Ababa); times are stored in UTC (run the database in UTC).
- GPS points are recorded only during a shift that the cashier starts and ends, while the app is open on screen.

## 8. Layout

```
backend/sql/001_base_schema.sql   base tables (migration 001)
backend/src/migrations.ts         numbered, idempotent migrations (001-004)
backend/src/middleware.ts         security headers, request log, rate limit, error format
backend/src/routes/*              auth, catalog, trips, sales and expenses, restock, analytics, fsr, feedback, users, system ...
backend/src/services/             reconcile (the two checks), pricing, access, rankings, customers, permissions
backend/src/tests/                api, v1 (FSR, feedback, plans, admin), matrix (roles x routes), platform
frontend/src/offline.ts           IndexedDB outbox and background sync (sales, expenses, feedback)
frontend/src/ui.tsx, styles.css   design system: states, fields, confirm button, tokens
frontend/src/pages/*              screens (one group per role)
e2e/browser-pass.mjs              Playwright browser pass
backup-restore-test.sh            backup and restore check
```

Out of scope in this version: demand forecasting, payroll, real SMS sending and automatic bank verification.
