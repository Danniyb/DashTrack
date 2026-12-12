-- Route Sales and Cash Reconciliation System for Dashen Brewery Company: base schema (migration 001).
-- Applied by `npm run db:migrate`. The DB server should run in UTC (all DATETIMEs are stored as UTC).

CREATE TABLE IF NOT EXISTS vehicles (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  plate VARCHAR(32) NOT NULL UNIQUE,
  agent_id INT UNSIGNED NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,      -- inactive vehicles can't be planned; history stays valid
  INDEX (agent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  username VARCHAR(60) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role ENUM('warehouse','cashier','agent','management') NOT NULL,
  vehicle_id INT UNSIGNED NULL,           -- cashiers: the vehicle they ride on
  active TINYINT(1) NOT NULL DEFAULT 1,
  token_version INT NOT NULL DEFAULT 0,          -- bump to end all of this user's sessions
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Beer types are never hard-deleted: active=0 hides them from new sales only.
CREATE TABLE IF NOT EXISTS beer_types (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Prices are versioned (append-only); the price in force at sale time is frozen on the sale.
CREATE TABLE IF NOT EXISTS beer_prices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  beer_type_id INT UNSIGNED NOT NULL,
  price_per_dozen DECIMAL(12,2) NOT NULL,
  effective_from DATETIME NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  INDEX (beer_type_id, effective_from),
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL UNIQUE,      -- case-insensitive via collation
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT UNSIGNED NULL,
  merged_into_id INT UNSIGNED NULL          -- set when merged into another record
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Depot stock (dozens). May go negative: mismatches are flagged, never blocked.
CREATE TABLE IF NOT EXISTS warehouse_stock (
  beer_type_id INT UNSIGNED PRIMARY KEY,
  dozens INT NOT NULL DEFAULT 0,
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One trip = one vehicle on one day.
CREATE TABLE IF NOT EXISTS trips (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vehicle_id INT UNSIGNED NOT NULL,
  trip_date DATE NOT NULL,
  status ENUM('planned','loaded','closed','reconciled') NOT NULL DEFAULT 'planned',
  created_by INT UNSIGNED NOT NULL,
  reconciled_by INT UNSIGNED NULL,
  reconciled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_vehicle_day (vehicle_id, trip_date),
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- allocated: set by agent. loaded: recorded independently by warehouse. returned: recorded by cashier.
CREATE TABLE IF NOT EXISTS trip_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  trip_id INT UNSIGNED NOT NULL,
  beer_type_id INT UNSIGNED NOT NULL,
  allocated_dozens INT NOT NULL DEFAULT 0,
  loaded_dozens INT NOT NULL DEFAULT 0,
  returned_dozens INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_trip_beer (trip_id, beer_type_id),
  FOREIGN KEY (trip_id) REFERENCES trips(id),
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- id is generated on the cashier's device => idempotent offline sync.
CREATE TABLE IF NOT EXISTS sales (
  id CHAR(36) PRIMARY KEY,
  trip_id INT UNSIGNED NOT NULL,
  beer_type_id INT UNSIGNED NOT NULL,
  customer_id INT UNSIGNED NOT NULL,
  dozens INT UNSIGNED NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,       -- frozen price per dozen
  payment_method ENUM('cash','bank_transfer') NOT NULL,
  bank_reference VARCHAR(80) NULL,
  promotion_id INT UNSIGNED NULL,          -- which promotion (if any) set the frozen price
  sold_at DATETIME NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (trip_id), INDEX (customer_id), INDEX (sold_at),
  FOREIGN KEY (trip_id) REFERENCES trips(id),
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id),
  FOREIGN KEY (customer_id) REFERENCES customers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS expenses (
  id CHAR(36) PRIMARY KEY,
  trip_id INT UNSIGNED NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  description VARCHAR(255) NOT NULL,
  incurred_at DATETIME NOT NULL,
  status ENUM('claimed','verified','flagged') NOT NULL DEFAULT 'claimed',
  verified_by INT UNSIGNED NULL,
  verified_at DATETIME NULL,
  note VARCHAR(255) NULL,
  created_by INT UNSIGNED NOT NULL,
  INDEX (trip_id),
  FOREIGN KEY (trip_id) REFERENCES trips(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cashier's end-of-day money hand-in.
CREATE TABLE IF NOT EXISTS settlements (
  trip_id INT UNSIGNED PRIMARY KEY,
  cash_deposited DECIMAL(12,2) NOT NULL,
  bank_transfer_forwarded DECIMAL(12,2) NOT NULL,
  deposit_reference VARCHAR(80) NULL,
  submitted_by INT UNSIGNED NOT NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (trip_id) REFERENCES trips(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Permanent history of every mismatch found at reconciliation (reason may be NULL = unexplained).
CREATE TABLE IF NOT EXISTS discrepancies (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  trip_id INT UNSIGNED NOT NULL,
  kind ENUM('money','stock') NOT NULL,
  beer_type_id INT UNSIGNED NULL,
  amount DECIMAL(12,2) NOT NULL,           -- money: birr short(+)/over(-); stock: dozens
  reason VARCHAR(255) NULL,
  recorded_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (trip_id),
  FOREIGN KEY (trip_id) REFERENCES trips(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS restock_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  status ENUM('requested','forwarded','ordered','in_transit','received_confirmed','received_discrepancy') NOT NULL DEFAULT 'requested',
  note VARCHAR(255) NULL,
  receive_note VARCHAR(255) NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS restock_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id INT UNSIGNED NOT NULL,
  beer_type_id INT UNSIGNED NOT NULL,
  ordered_dozens INT NOT NULL DEFAULT 0,
  received_dozens INT NULL,
  UNIQUE KEY uq_req_beer (request_id, beer_type_id),
  FOREIGN KEY (request_id) REFERENCES restock_requests(id),
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS restock_events (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id INT UNSIGNED NOT NULL,
  status VARCHAR(32) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (request_id),
  FOREIGN KEY (request_id) REFERENCES restock_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  action VARCHAR(60) NOT NULL,
  entity VARCHAR(40) NOT NULL,
  entity_id VARCHAR(40) NULL,
  details JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Management-granted privileges for agents. A row = granted.
CREATE TABLE IF NOT EXISTS agent_permissions (
  user_id INT UNSIGNED NOT NULL,
  permission VARCHAR(40) NOT NULL,
  granted_by INT UNSIGNED NOT NULL,
  granted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, permission),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cashier shifts and GPS trail ("Start Shift" / "End Shift").
CREATE TABLE IF NOT EXISTS shifts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  trip_id INT UNSIGNED NULL,
  started_at DATETIME NOT NULL,
  ended_at DATETIME NULL,
  INDEX (user_id), INDEX (trip_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS location_points (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shift_id INT UNSIGNED NOT NULL,
  lat DECIMAL(9,6) NOT NULL,
  lng DECIMAL(9,6) NOT NULL,
  accuracy_m INT NULL,
  recorded_at DATETIME NOT NULL,
  UNIQUE KEY uq_shift_time (shift_id, recorded_at),   -- retries can't duplicate points
  FOREIGN KEY (shift_id) REFERENCES shifts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Promotions: a temporary price for one beer type in a time window. The price used is frozen onto each sale.
CREATE TABLE IF NOT EXISTS promotions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  beer_type_id INT UNSIGNED NOT NULL,
  promo_price DECIMAL(12,2) NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  cancelled_at DATETIME NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (beer_type_id, starts_at),
  FOREIGN KEY (beer_type_id) REFERENCES beer_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Agent -> management proactive snapshots.
CREATE TABLE IF NOT EXISTS highlights (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  agent_id INT UNSIGNED NOT NULL,
  message VARCHAR(500) NULL,
  snapshot JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (created_at),
  FOREIGN KEY (agent_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
