# CHANGES: version 1.0

Route Sales and Cash Reconciliation System for Dashen Brewery Company.
This file lists everything that changed from the previous version, so the paper (Chapters 2 and 3) can be updated to match the code.

Test results for this version: backend typecheck PASS, backend tests 127/127 PASS, frontend build PASS, browser pass 30/30 PASS, backup and restore test PASS.

---

## 1. Roles

| Role | Status | What it does |
|---|---|---|
| Cashier | unchanged | Sales, expenses, shift, closing the day |
| Warehouse man | changed | Loading, depot stock, restock. **No longer receives the money hand-in (settlement) with a trip** |
| Agent | changed | As before, plus **changes a trip plan until loading (FR-08)**, **reads and handles feedback (FR-48, FR-49)** |
| Management | changed | As before, plus **reads and handles feedback**, **edits users (name, role, vehicle)**, **reassigns a vehicle's agent** |
| **FSR** (Fabrica Sales Representative) | **new** | Plans trips (FR-07), sees confirmed sales only, never money (FR-37, FR-38), records customer feedback, also offline (FR-45 to FR-47) |
| **System Admin** | **new** (was on hold in the paper) | Technical role: users, vehicles, system information. **No access to any financial or commercial data** (no trips, sales, prices, stock, reports, feedback, audit log). Management keeps all its FR-05 user powers |

Business rule added to code: **only one active FSR account** at a time (BR-15). Creating or reactivating a second FSR is refused with a clear message.

Agent privileges: management can grant six privileges per agent. Four are in FR-06 (`price.change`, `beer_type.manage`, `promotion.manage`, `customer.merge`). **Two are not in the paper yet and were kept on request:** `employee.add` (add and manage cashiers on the agent's own vehicles and warehouse staff) and `vehicle.add` (add vehicles under himself).

---

## 2. Database (for Section 3.9 / 3.10 and the ER diagram)

The ER diagram had 21 tables. The database now has **23 tables**.

### New tables

**`feedback`** (FR-45 to FR-49)

| Column | Type | Notes |
|---|---|---|
| id | CHAR(36) PK | UUID generated on the FSR's device (idempotent offline sync) |
| customer_id | INT FK → customers.id | Found by name (case-insensitive) or created, like a sale |
| type | ENUM('stock_out','price','quality','service','other') | |
| comment | VARCHAR(1000) | |
| status | ENUM('new','handled') | default 'new' |
| recorded_at | DATETIME | Time on the device when the FSR recorded it |
| created_by | INT FK → users.id | The FSR |
| synced_at | DATETIME | When the server received it |
| handled_by | INT FK → users.id, NULL | Agent or management who marked it handled |
| handled_at | DATETIME NULL | |

Indexes: (status, recorded_at), (customer_id).

**`schema_migrations`** (technical): `id` VARCHAR(64) PK, `description`, `applied_at`. Records which numbered migration has been applied.

### New columns

| Table.column | Type | Why |
|---|---|---|
| trips.updated_by | INT FK → users.id, NULL | Who last changed the trip plan (FR-08) |
| trips.updated_at | DATETIME NULL | When the plan was last changed |
| users.role | ENUM now also has `'fsr'` and `'admin'` | New roles |

### Already in the code but missing from the ER diagram

| Table.column | Notes |
|---|---|
| vehicles.active | TINYINT(1). Inactive vehicles cannot get new trips; history stays |

### New foreign keys (integrity, migration 003)

vehicles.agent_id → users, customers.created_by → users, customers.merged_into_id → customers, trips.created_by → users, trips.reconciled_by → users, sales.created_by → users, sales.promotion_id → promotions, expenses.created_by → users, expenses.verified_by → users, settlements.submitted_by → users, discrepancies.recorded_by → users, discrepancies.beer_type_id → beer_types, restock_requests.created_by → users, restock_events.user_id → users, audit_log.user_id → users, agent_permissions.granted_by → users, shifts.trip_id → trips, promotions.created_by → users, plus trips.updated_by → users and the three feedback keys.

Note for the diagram: several `created_by` style columns are drawn as `varchar` in ER_Diagram_all_tables.dbml. In the database they are `INT` foreign keys to `users.id`.

### New indexes

trips (trip_date, status), trips (status), users (role, active), expenses (status), restock_requests (status), discrepancies (created_at), customers (active, name).

### Migrations

`backend/sql/schema.sql` became `backend/sql/001_base_schema.sql`. Migrations are numbered and recorded (`backend/src/migrations.ts`):

| Id | Content |
|---|---|
| 001_base_schema | All base tables |
| 002_legacy_columns | Columns added during early development |
| 003_integrity | Foreign keys and indexes above |
| 004_fsr_feedback_admin | New roles, trip plan tracking columns, feedback table |

Every step checks the current schema first, so `npm run db:migrate` is safe to run any number of times, on MySQL 8 or MariaDB.

Database, user and cookie names changed from `dashtrack` to **`route_sales`** (test database `route_sales_test`, session cookie `rs_session`).

---

## 3. API endpoints

All endpoints are under `/api`. Every error now has the same shape: `{ "error": "message", "code": "VALIDATION_ERROR", "details": [ { "field", "message" } ] }`.

### New

| Method and path | Roles | Requirement |
|---|---|---|
| PUT /trips/:id/plan | Agent (own vehicles) | FR-08. 409 "locked" once loading is recorded |
| GET /fsr/trips?from&to | FSR | FR-37. Reconciled trips only, sales totals only |
| GET /fsr/trips/:id | FSR | FR-37. By beer type, by customer, sale lines (no payment method or reference). 404 if not reconciled |
| GET /fsr/analytics?range | FSR | FR-38. Rankings over reconciled trips only |
| GET /fsr/plans?date | FSR | FR-07. Trips of a date with the plan only (no sales) |
| POST /feedback | FSR | FR-45, FR-46. Idempotent on the device UUID |
| GET /feedback?status&type&q | FSR (own), Agent, Management | FR-47, FR-48 |
| POST /feedback/:id/handled | Agent, Management | FR-49. Records who and when; no replies |
| PATCH /users/:id | Management, System Admin | Change name, role, vehicle (ends the user's sessions when access changes) |
| PATCH /vehicles/:id | Management, System Admin | Reassign the supervising agent |
| GET /system | System Admin | Versions, settings (read-only), migrations, account counts |

### Changed

| Endpoint | Change |
|---|---|
| POST /trips | Now also for the **FSR** (any active vehicle). Rejects past dates, duplicate or unknown beer types, and plans with no dozens |
| GET /trips, GET /trips/:id | Include `plannedBy`, `plannedByRole`, `updatedBy`, `updatedAt`. GET /trips/:id no longer includes the settlement for the warehouse man |
| PUT /trips/:id/loading, POST /trips/:id/close, POST /trips/:id/reconcile | The status check now happens inside the transaction with a row lock, so two people acting at the same moment cannot both succeed |
| /users, /vehicles/all, POST /vehicles, POST /vehicles/:id/active | Now also for the System Admin |
| GET /beer-types | No longer open to every signed-in user: not the System Admin |
| GET /customers | No longer open to every signed-in user: Cashier, Agent, Management, FSR |
| GET /health | Also checks the database; answers 503 if it is down |
| List endpoints (audit, discrepancies, restock, promotions, highlights, customers/admin, users, feedback, fsr/trips) | Accept `limit` (1 to 200) and `offset`; the total is in the `X-Total-Count` header |
| GET /reports/discrepancies | Also filters by `kind` (money or stock) |
| POST /auth/login | Also rate-limited per device (30 per minute by default) on top of the per-user lockout |

---

## 4. Backend quality and security

- Zod validation on every body, path id and query value (dates, ids, ranges, filters, limits).
- One error format and correct status codes: 400 validation, 401 not signed in, 403 role or privilege, 404 not found, 409 conflict, 413 too large, 429 rate-limited, 500 without any internal detail. Unknown endpoints return 404 and invalid JSON returns 400.
- Security headers on every API response (no-sniff, deny framing, no referrer, strict CSP, no-store, HSTS in production) and in Caddy for the web app.
- Production refuses to start with a default or short JWT secret, or a default database password (NFR-05).
- One JSON log line per request (method, path, status, time, user id; never bodies or query strings). Errors are logged with stack traces on the server only.
- Code split into `middleware.ts` (headers, logging, rate limit, errors), `migrations.ts`, `services/customers.ts` (shared customer lookup), and `services/rankings.ts` (shared by management, agent and FSR analytics).

## 5. Tests

| File | Tests | What it proves |
|---|---|---|
| api.test.ts | 38 | All original tests, unchanged in substance |
| platform.test.ts | 9 | Health, headers, error format, bad input, no stack traces, pagination, login rate limit, production checks, idempotent migrations |
| v1.test.ts | 21 | FSR planning, plan editing and lock, FSR sees confirmed sales only, **no money field in any FSR response** (scans every key), every money endpoint refused for the FSR, feedback with duplicate-safe sync, mark handled, System Admin powers and limits, warehouse gets no settlement |
| matrix.test.ts | 59 | Role × route matrix: 57 route groups × 6 roles + anonymous, plus 2 checks |
| **Total** | **127** | |

Browser pass (`e2e/browser-pass.mjs`, Playwright): 30 steps over the full daily flow, including offline sale and offline feedback with a reload while offline, accessibility checks, phone layout, the phone menu drawer, the user menu, and a check that the management sidebar fits a 1366×768 laptop screen without scrolling.

Backup: `backup-restore-test.sh` dumps the database with `mariadb-dump`, restores it into a scratch database and compares every table's row count and checksum.

---

## 6. Screens by role (for the navigation diagram and UI prototypes)

| Screen | Path | Cashier | Warehouse | Agent | Management | FSR | Admin |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Sign in | (any, signed out) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Account (change password, opened from the user menu at the top right) | /account | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Today (trip, sale, expense, shift, end of day) | / | ✓ | | | | | |
| Loading | / | | ✓ | | | | |
| Depot stock | /stock | | ✓ | | | | |
| Restock | /restock | | ✓ | ✓ | ✓ | | |
| Trips (list and plan) | / (agent), /trips (mgmt) | | | ✓ | ✓ | | |
| Trip detail (plan, change plan, money and stock checks, expenses, route trail, sales, reconcile) | /trips/:id | | | ✓ | ✓ (read) | | |
| Dashboard (fleet today, rankings, highlights) | /dashboard (agent), / (mgmt) | | | ✓ | ✓ | | |
| Customer feedback inbox | /feedback | | | ✓ | ✓ | | |
| Beers and prices | /beers | | | ✓ | ✓ | | |
| Promotions | /promotions | | | ✓ | ✓ | | |
| Customers (review and merge) | /customers | | | ✓ | ✓ | | |
| Discrepancy history | /discrepancies | | | ✓ | ✓ | | |
| Team (only with employee.add or vehicle.add) | /users | | | ✓ | | | |
| Agent privileges | /permissions | | | | ✓ | | |
| Users and vehicles | /users (mgmt), / (admin) | | | | ✓ | | ✓ |
| Audit log | /audit | | | | ✓ | | |
| Confirmed sales | / | | | | | ✓ | |
| Confirmed trip detail | /sales/:id | | | | | ✓ | |
| Rankings (confirmed trips) | /rankings | | | | | ✓ | |
| Plan trips | /plan | | | | | ✓ | |
| Customer feedback (record, my feedback) | /feedback | | | | | ✓ | |
| System | /system | | | | | | ✓ |

Navigation is a fixed sidebar with the screens grouped by area (management: Overview, Operations, Sales & customers, Catalog, Administration; cashier: My route; warehouse: Warehouse; FSR: Sales, Field work; admin: Administration). On a phone the sidebar becomes a drawer opened with the Menu button. A role's navigation shows only its screens, and paths of other roles' screens are not registered for it (they lead to its home screen). The server enforces the same rules.

## 7. Frontend

- Layout (operations console style): fixed dark sidebar grouped by area with icons and a "new feedback" count badge; sticky top bar with the current screen name, the offline sync status (cashier and FSR) and a user menu dropdown (account and password, sign out); every screen has a page title and a one-line description; cards have a header bar; tables have uppercase column headers and row hover; status values are coloured pills.
- KPI tiles: management and agent Dashboard (vehicles out today, sales value today, awaiting reconciliation, reconciled today); FSR confirmed sales (confirmed trips, dozens sold, sales value) and FSR trip detail (vehicle, dozens sold, sales value). No money tile is shown to the FSR beyond sales value, as before.
- Sign-in is a split screen (brand panel and form); on a phone only the form shows.

- New screens: FSR confirmed sales, confirmed trip detail, rankings, plan trips, feedback (FSR); feedback inbox (agent and management); System (admin); plan editing inside Trip detail (agent); edit user and reassign agent (management and admin).
- Shared design system in `ui.tsx` and `styles.css`: spacing and radius tokens, Loading, Empty and Error-with-retry states (`useLoad`, `Loaded`), `Field` with inline validation messages, `ConfirmButton` (in-page confirmation for deactivate, reset password, remove entry, reconcile, sign out with unsent entries).
- Offline (cashier and FSR): one outbox for sales, expenses and feedback; a status pill in the top bar ("All synced", "2 waiting to sync", "Offline", "1 rejected") with **Sync now**; rejected entries show the server's reason, labelled **conflict** for 409, with **Retry** and **Remove**; entries survive reloads and are kept per user on a shared phone; sync also runs when the app comes back to the screen.
- Accessibility (NFR-10, NFR-12, NFR-15): every control has a label (checked by the browser pass), skip-to-content link, keyboard-reachable rows (links instead of clickable table rows), visible focus outline, `aria-live` sync status, `role="alert"` errors, colour contrast raised to WCAG AA for the amber buttons and text, reduced-motion support, 44 px touch targets, screen-reader captions on tables.
- Responsive: phone layout checked at 390 px wide for cashier, FSR and warehouse (no horizontal overflow).
- Rebrand: app name, browser titles, PWA manifest, login screen, top bar, README and code comments say "Route Sales and Cash Reconciliation System" (Dashen Brewery Company where appropriate). The old name appears nowhere in the app (checked by the browser pass).

## 8. Problems found and fixed

| Problem | Why it mattered | Fix | How it was checked |
|---|---|---|---|
| The warehouse man's trip view included the settlement (cash deposited, bank transfers) | Money data reached a role that does not handle money | Settlement left out of the trip record for the warehouse role | Test "gives the warehouse man the plan and quantities but not the money handed in" |
| Any signed-in role could read beer prices and customer names | The new System Admin role must see no commercial data | Explicit role lists on GET /beer-types and GET /customers | Role × route matrix test |
| Loading, closing and reconciling checked the trip status before the transaction | Two people acting at the same moment could both pass the check | Status re-checked inside the transaction with `SELECT … FOR UPDATE` | Existing and new flow tests; plan-lock test |
| Agents without the `employee.add` privilege got 400/404 instead of 403 on user routes | Reveals whether a user exists, and the wrong error | Privilege checked first, for the whole /users route group | Matrix test |
| Path ids and query values were not validated (for example `/trips/abc`) | Unclear errors, possible 500s | Shared Zod helpers for ids, dates, tripId, ranges, limits | platform.test.ts |
| Trip rows and dashboard tiles were clickable `<tr>`/`<div>` elements whose links ignored the keyboard | Keyboard users could not open a trip | Real links | Browser pass keyboard step |
| "Reconciled." and "Loading recorded." confirmations vanished right after success | The user could not see that the action worked | Messages kept after the screen refreshes | Browser pass |
| Destructive actions used the browser `confirm()` dialog | Blocks the page, not accessible, inconsistent | In-page `ConfirmButton` | Browser pass |
| Several screens had no loading or error state (stock, audit, permissions, highlights) | Blank screen on a slow or failed request | `useLoad` / `Loaded` everywhere | Browser pass opens every management screen and checks for errors |
| Amber buttons had a contrast ratio of about 3.6:1 | Below WCAG AA for normal text | Darker amber (about 6:1) | Manual check of the colour values |

---

## 9. FR coverage after version 1.0 (all 49 covered)

| FR | Screen (role) | Endpoint |
|---|---|---|
| FR-01 | Sign in (all) | POST /auth/login, /auth/logout, GET /auth/me |
| FR-02 | Role navigation (all) | role and privilege guard on every route; matrix test |
| FR-03 | Account (all) | POST /auth/password |
| FR-04 | Sign in | per-user lockout + per-device rate limit on POST /auth/login |
| FR-05 | Users and vehicles (Management; also System Admin) | POST /users/:id/active, /revoke, /reset-password |
| FR-06 | Agent privileges (Management) | GET/PUT /permissions |
| FR-07 | Trips (Agent), Plan trips (FSR) | POST /trips |
| FR-08 | Trip detail → Change plan (Agent) | PUT /trips/:id/plan |
| FR-09 | Loading (Warehouse) | PUT /trips/:id/loading |
| FR-10 | Loading, Depot stock (Warehouse) | PUT /trips/:id/loading, GET /stock |
| FR-11 | Today (Cashier) | POST /sales |
| FR-12 | (system) | services/pricing.ts |
| FR-13 | Today (Cashier) | POST /sales |
| FR-14 | Today (Cashier) | offline outbox + POST /sales, /expenses (idempotent) |
| FR-15 | Today + sync status (Cashier) | offline outbox |
| FR-16 | Today (Cashier) | GET /customers, POST /sales |
| FR-17 | Customers (Agent with privilege, Management) | POST /customers/merge |
| FR-18 | Today (Cashier) | POST /expenses |
| FR-19 | Trip detail | GET /expenses (anomaly flag) |
| FR-20 | Trip detail (Agent) | PATCH /expenses/:id |
| FR-21 | Today → End of day (Cashier) | POST /trips/:id/close |
| FR-22 | (system) | POST /trips/:id/close |
| FR-23 | Trip detail (Agent, Management) | GET /trips/:id/reconciliation |
| FR-24 | Trip detail (Agent, Management) | GET /trips/:id/reconciliation |
| FR-25 | Trip detail (Agent) | POST /trips/:id/reconcile |
| FR-26 | Discrepancy history (Agent, Management) | GET /reports/discrepancies |
| FR-27 | Beers and prices | POST, PATCH /beer-types |
| FR-28 | Beers and prices | POST /beer-types/:id/prices |
| FR-29 | Promotions | POST /promotions, /promotions/:id/cancel |
| FR-30 | Restock (Warehouse) | POST /restock |
| FR-31 | Restock (Agent) | POST /restock/:id/forward |
| FR-32 | Restock (Management) | POST /restock/:id/order, /transit |
| FR-33 | Restock (Warehouse) | POST /restock/:id/receive |
| FR-34 | (system) | POST /restock/:id/receive |
| FR-35 | Restock | restock_events |
| FR-36 | Dashboard (Agent, Management) | GET /analytics (fleetToday) |
| FR-37 | Confirmed sales, Confirmed trip (FSR) | GET /fsr/trips, /fsr/trips/:id |
| FR-38 | Dashboard (Agent, Management), Rankings (FSR) | GET /analytics, GET /fsr/analytics |
| FR-39 | Dashboard (Agent) | POST /highlights |
| FR-40 | Dashboard (Agent, Management) | GET /highlights |
| FR-41 | Audit log (Management) | GET /reports/audit |
| FR-42 | Today → Shift tracking (Cashier) | POST /shifts/start, /shifts/:id/end |
| FR-43 | (system) | POST /shifts/:id/points |
| FR-44 | Trip detail → Route trail (Agent, Management) | GET /shifts/route |
| FR-45 | Feedback (FSR) | POST /feedback |
| FR-46 | Feedback (FSR, offline) | offline outbox + POST /feedback (idempotent) |
| FR-47 | Feedback → My feedback (FSR) | GET /feedback |
| FR-48 | Feedback (Agent, Management) | GET /feedback |
| FR-49 | Feedback → Mark handled (Agent, Management) | POST /feedback/:id/handled |

### Things in the code that the paper should mention

1. The System Admin role (sixth actor) and its screens.
2. The `feedback` and `schema_migrations` tables, the `trips.updated_by` / `trips.updated_at` columns, and `vehicles.active` (section 2).
3. The two extra agent privileges `employee.add` and `vehicle.add` (FR-06 lists four).
4. Creating users and vehicles, editing a user's role or vehicle, and reassigning a vehicle's agent in the app (FR-05 lists deactivate, end sessions and temporary password).
5. Only one active FSR account at a time (BR-15).
6. System settings (time zone, expense threshold) are read-only on the System screen and set in the server configuration, as FR-19 states.
