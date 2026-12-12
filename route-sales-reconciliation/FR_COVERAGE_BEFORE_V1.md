# FR coverage of the current code (before v1.0 work)

Source of FR IDs: Chapter2_Updated_Distributor_FSR.docx, Table 2.4. Checked against the code in the uploaded zip on Dec 12, 2026.
Legend: ✅ covered · ⚠️ partly covered / differs from the paper · ❌ missing

| FR | Short name | Screen (role) | Endpoint(s) | Status |
|---|---|---|---|---|
| FR-01 | Sign in / sign out | Login (all) | POST /api/auth/login, /logout, GET /me | ✅ |
| FR-02 | Role-based access | Role nav (all) | requireRole/requirePermission on every route | ⚠️ only 4 roles; FSR missing |
| FR-03 | Change own password, forced change of temp password | Account (all) | POST /api/auth/password | ✅ |
| FR-04 | Temporary sign-in block | Login | lockout in routes/auth.ts (10 fails / 15 min) | ✅ |
| FR-05 | Deactivate/reactivate, end sessions, temp password | Users (mgmt) | POST /api/users/:id/active, /revoke, /reset-password | ✅ |
| FR-06 | Grant/withdraw agent privileges (4) | Agent permissions (mgmt) | GET/PUT /api/permissions | ⚠️ code has 2 extra privileges (employee.add, vehicle.add) not in the paper |
| FR-07 | Plan trip (agent or FSR), one per vehicle per date | Trips (agent) | POST /api/trips | ⚠️ agent only; FSR missing |
| FR-08 | Agent edits plan until loading recorded | – | – | ❌ |
| FR-09 | Warehouse records loaded dozens | Loading (warehouse) | PUT /api/trips/:id/loading | ✅ |
| FR-10 | Stock reduced by loading, negative warning | Loading, Depot stock | PUT /api/trips/:id/loading, GET /api/stock | ✅ |
| FR-11 | Cashier records sale | Today (cashier) | POST /api/sales | ✅ |
| FR-12 | Price frozen, promo price if running | – | services/pricing.ts | ✅ |
| FR-13 | Reject sale: not loaded / reconciled / no price | Today (cashier) | POST /api/sales | ✅ |
| FR-14 | Offline sales and expenses, no duplicates | Today (cashier) | offline.ts outbox + client UUID | ✅ |
| FR-15 | Pending count, rejected entries, no close while pending | Today (cashier) | offline.ts | ✅ |
| FR-16 | Customer created on first sale, case-insensitive suggest | Today (cashier) | GET /api/customers, POST /api/sales | ✅ |
| FR-17 | Merge duplicate customer (privilege) | Customers (agent, mgmt) | POST /api/customers/merge | ✅ |
| FR-18 | Record expense | Today (cashier) | POST /api/expenses | ✅ |
| FR-19 | Unusual expense flag (single or day total) | Trip detail | GET /api/expenses (anomaly) | ✅ |
| FR-20 | Agent verifies/flags expense with note | Trip detail (agent) | PATCH /api/expenses/:id | ✅ |
| FR-21 | Close the day | Today (cashier) | POST /api/trips/:id/close | ✅ |
| FR-22 | Returned dozens back to stock | – | POST /api/trips/:id/close | ✅ |
| FR-23 | Money check | Trip detail (agent, mgmt) | GET /api/trips/:id/reconciliation | ✅ |
| FR-24 | Stock check | Trip detail (agent, mgmt) | GET /api/trips/:id/reconciliation | ✅ |
| FR-25 | Confirm reconciliation, store mismatches with reason | Trip detail (agent) | POST /api/trips/:id/reconcile | ✅ |
| FR-26 | Mismatch history, filter vehicle/date | Discrepancies (agent, mgmt) | GET /api/reports/discrepancies | ✅ |
| FR-27 | Add/deactivate beer type (privilege) | Beers & prices | POST/PATCH /api/beer-types | ✅ |
| FR-28 | New price from a time (privilege) | Beers & prices | POST /api/beer-types/:id/prices | ✅ |
| FR-29 | Create/cancel promotion (privilege) | Promotions | POST /api/promotions, /:id/cancel | ✅ |
| FR-30 | Warehouse creates restock request | Restock (warehouse) | POST /api/restock | ✅ |
| FR-31 | Agent forwards request | Restock (agent) | POST /api/restock/:id/forward | ✅ |
| FR-32 | Management orders, marks in transit | Restock (mgmt) | POST /api/restock/:id/order, /in_transit | ✅ |
| FR-33 | Warehouse records received, stock added | Restock (warehouse) | POST /api/restock/:id/receive | ✅ |
| FR-34 | Confirmed vs discrepancy | – | POST /api/restock/:id/receive | ✅ |
| FR-35 | Each restock step with user and time | Restock | restock_events | ✅ |
| FR-36 | Today's status and sales value per vehicle | Dashboard (agent, mgmt) | GET /api/analytics (fleetToday) | ✅ |
| FR-37 | FSR sees confirmed trips' sales, never money | – | – | ❌ |
| FR-38 | Rankings week/month/all (agent, mgmt, FSR) | Dashboard (agent, mgmt) | GET /api/analytics | ⚠️ FSR missing (FSR must see reconciled trips only) |
| FR-39 | Agent sends highlight | Dashboard (agent) | POST /api/highlights | ✅ |
| FR-40 | View highlights | Dashboard | GET /api/highlights | ✅ |
| FR-41 | Audit log of listed actions | Audit log (mgmt) | GET /api/reports/audit | ✅ |
| FR-42 | Start/end shift | Today (cashier) | POST /api/shifts/start, /:id/end | ✅ |
| FR-43 | Location points, offline, no duplicates | Today (cashier) | POST /api/shifts/:id/points | ✅ |
| FR-44 | Route trail with name, times, distance | Trip detail (agent, mgmt) | GET /api/shifts/route | ✅ |
| FR-45 | FSR records feedback | – | – | ❌ |
| FR-46 | Feedback offline, no duplicates | – | – | ❌ |
| FR-47 | FSR sees feedback status | – | – | ❌ |
| FR-48 | Agent/mgmt read feedback | – | – | ❌ |
| FR-49 | Agent/mgmt mark handled (who, when) | – | – | ❌ |

## Summary
- Covered: 38 of 49. Partly: 4 (FR-02, FR-06, FR-07, FR-38). Missing: 7 (FR-08, FR-37, FR-45 to FR-49).
- Everything partly covered or missing comes from the FSR role, feedback and trip-plan editing, which v1.0 adds.

## Code that the paper does not describe (tell the paper or remove)
1. Agent privileges `employee.add` and `vehicle.add` (agents adding cashiers, warehouse staff and vehicles). FR-06 lists only four privileges.
2. Creating users and vehicles from the web app (Users screen). FR-05 only mentions deactivate, end sessions and temporary password; UC-26 "manages user accounts" covers it loosely.
3. `vehicles.active` column (deactivate a vehicle). It is in the schema but not in ER_Diagram_all_tables.dbml.
4. System Admin role: on hold in the paper.
