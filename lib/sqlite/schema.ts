import { uniqueKey } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  migrateModule,
  moduleSchemaVersion,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";
import { SEED_AT } from "@handijitcom/domain-product/sqlite";
import { sortKeyTr } from "@handijitcom/tr";

import { SEED_REASONS, VIRTUAL_WAREHOUSES } from "@handijitcom/domain-stock";

import { SEED_IDS } from "./fixed-ids";
import { STOCK_TABLES } from "./tables";

/**
 * The module's tables (data contract 1.1, stock extraction §3.2; declared in `STOCK_TABLES`).
 *
 * - The main, ledger and document tables carry the common columns: a UUIDv7 `id`, `version`,
 *   ISO 8601 `created_at` and `updated_at`, `deleted_at`. Codes, lot numbers, serial numbers and
 *   reason names are unique among live rows through their folded keys (`uniqueKey`), never
 *   `COLLATE NOCASE`. A warehouse's `name_sort` is its name's Turkish sort key (`@handijitcom/tr`'s
 *   `sortKeyTr`, whose binary order is `compareTr`'s): the warehouse list walks
 *   `(sort, name_sort, id)`.
 * - Quantities are `Qty4`, unit and average costs `Price4`, values `Kurus` (data contract §4.1).
 * - The ledger (`stock_movement`) is ordered by `(created_at, id)`: the file's clock gives every
 *   row its own `created_at` (stock extraction SÇ12). A movement is never changed; a reversing
 *   movement names the one it undoes (`reverses_id`). Its `kind` has no CHECK: the service takes
 *   the shipped sixteen and the ones a program adds (`movementKinds`, motor §4.13), so a sector
 *   package's new kind needs no migration of this table.
 * - The derived tables (`stock_balance`, `stock_summary`, `stock_item_total`, `stock_daily`,
 *   `stock_item_cost`, `stock_serial_state`) are keyed by their source's key, kept in the
 *   movement's transaction and rebuilt from the ledger at will (rowid tables: data contract §2.2
 *   keeps `WITHOUT ROWID` to auxiliary tables). A balance's "no location" and "no lot" are `''`;
 *   a value is in TRY (`currency`, §4.1).
 * - References to the product card are foreign keys (`product_variant`, `product_product`,
 *   `product_product_unit`: the dependency's direction); a supplier and a movement's source are
 *   polymorphic (data contract §3.2).
 * - Every index of the ledger carries a query (README "Indexes"): the newest movements, a
 *   variant's and a warehouse's movements in ledger order, a source's movements, a serial's, a
 *   lot's, a location's, a product unit's, the reversals, a period by day and the last inflow
 *   and outflow of each item.
 */
const STOCK_SCHEMA_SQL = `
CREATE TABLE stock_warehouse (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  name TEXT NOT NULL,
  name_sort TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'warehouse' CHECK (kind IN ('warehouse', 'store', 'vehicle', 'virtual')),
  virtual_kind TEXT CHECK (virtual_kind IN ('transit', 'custody', 'scrap', 'quarantine')),
  is_addressed INTEGER NOT NULL DEFAULT 0 CHECK (is_addressed IN (0, 1)),
  is_remote INTEGER NOT NULL DEFAULT 0 CHECK (is_remote IN (0, 1)),
  address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'passive')),
  sort INTEGER NOT NULL DEFAULT 0,
  CHECK ((kind = 'virtual') = (virtual_kind IS NOT NULL))
);
CREATE UNIQUE INDEX stock_warehouse_code_idx ON stock_warehouse (code_key) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX stock_warehouse_virtual_idx ON stock_warehouse (virtual_kind) WHERE virtual_kind IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE stock_location (
  ${COMMON_COLUMNS_SQL},
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'pick' CHECK (kind IN ('pick', 'reserve', 'receiving', 'shipping', 'return', 'quarantine')),
  pick_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'passive')),
  parent_id TEXT REFERENCES stock_location (id)
);
CREATE UNIQUE INDEX stock_location_code_idx ON stock_location (warehouse_id, code_key) WHERE deleted_at IS NULL;
CREATE INDEX stock_location_order_idx ON stock_location (warehouse_id, pick_order, code_key, id);
CREATE INDEX stock_location_parent_idx ON stock_location (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE stock_item_policy (
  ${COMMON_COLUMNS_SQL},
  variant_id TEXT NOT NULL REFERENCES product_variant (id),
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  min_qty INTEGER CHECK (min_qty IS NULL OR min_qty >= 0),
  max_qty INTEGER CHECK (max_qty IS NULL OR max_qty >= 0),
  order_multiple INTEGER CHECK (order_multiple IS NULL OR order_multiple > 0),
  lead_days INTEGER CHECK (lead_days IS NULL OR lead_days >= 0),
  supplier_type TEXT CHECK (supplier_type IS NULL OR supplier_type = 'party.account'),
  supplier_id TEXT,
  default_location_id TEXT REFERENCES stock_location (id),
  CHECK ((supplier_type IS NULL) = (supplier_id IS NULL))
);
CREATE UNIQUE INDEX stock_item_policy_idx ON stock_item_policy (variant_id, warehouse_id) WHERE deleted_at IS NULL;
CREATE INDEX stock_item_policy_warehouse_idx ON stock_item_policy (warehouse_id, variant_id) WHERE min_qty IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX stock_item_policy_location_idx ON stock_item_policy (default_location_id) WHERE default_location_id IS NOT NULL;

CREATE TABLE stock_lot (
  ${COMMON_COLUMNS_SQL},
  product_id TEXT NOT NULL REFERENCES product_product (id),
  lot_no TEXT NOT NULL,
  lot_key TEXT NOT NULL,
  supplier_lot_no TEXT NOT NULL DEFAULT '',
  produced_on TEXT,
  expires_on TEXT,
  status TEXT NOT NULL DEFAULT 'released' CHECK (status IN ('pending', 'released', 'promotion', 'blocked', 'quarantine', 'recalled', 'destroyed')),
  status_changed_at TEXT,
  first_in TEXT NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX stock_lot_no_idx ON stock_lot (product_id, lot_key) WHERE deleted_at IS NULL;
CREATE INDEX stock_lot_key_idx ON stock_lot (lot_key);
CREATE INDEX stock_lot_expiry_idx ON stock_lot (expires_on, id);
CREATE INDEX stock_lot_status_idx ON stock_lot (status, expires_on);

CREATE TABLE stock_serial (
  ${COMMON_COLUMNS_SQL},
  variant_id TEXT NOT NULL REFERENCES product_variant (id),
  serial_no TEXT NOT NULL,
  serial_key TEXT NOT NULL,
  second_no TEXT NOT NULL DEFAULT '',
  lot_id TEXT REFERENCES stock_lot (id),
  warranty_until TEXT,
  unit_cost INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX stock_serial_no_idx ON stock_serial (variant_id, serial_key) WHERE deleted_at IS NULL;
CREATE INDEX stock_serial_key_idx ON stock_serial (serial_key);
CREATE INDEX stock_serial_lot_idx ON stock_serial (lot_id) WHERE lot_id IS NOT NULL;

CREATE TABLE stock_reason (
  ${COMMON_COLUMNS_SQL},
  scope TEXT NOT NULL CHECK (scope IN ('scrap', 'count', 'return', 'manual', 'issue_exception', 'transfer', 'adjustment')),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);
CREATE UNIQUE INDEX stock_reason_name_idx ON stock_reason (scope, name_key) WHERE deleted_at IS NULL;

CREATE TABLE stock_movement (
  ${COMMON_COLUMNS_SQL},
  occurred_at TEXT NOT NULL,
  date TEXT NOT NULL,
  variant_id TEXT NOT NULL REFERENCES product_variant (id),
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  location_id TEXT REFERENCES stock_location (id),
  lot_id TEXT REFERENCES stock_lot (id),
  serial_id TEXT REFERENCES stock_serial (id),
  direction INTEGER NOT NULL CHECK (direction IN (1, -1)),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  entered_quantity INTEGER NOT NULL,
  product_unit_id TEXT REFERENCES product_product_unit (id),
  unit_cost INTEGER NOT NULL DEFAULT 0,
  avg_cost_after INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  source_type TEXT,
  source_id TEXT,
  source_line_id TEXT,
  reason_id TEXT REFERENCES stock_reason (id),
  is_manual INTEGER NOT NULL DEFAULT 0 CHECK (is_manual IN (0, 1)),
  reverses_id TEXT REFERENCES stock_movement (id),
  attributed_warehouse_id TEXT REFERENCES stock_warehouse (id),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  device_id INTEGER,
  CHECK ((source_type IS NULL) = (source_id IS NULL))
);
CREATE INDEX stock_movement_order_idx ON stock_movement (created_at, id);
CREATE INDEX stock_movement_variant_idx ON stock_movement (variant_id, created_at, id);
CREATE INDEX stock_movement_warehouse_idx ON stock_movement (warehouse_id, created_at, id);
CREATE INDEX stock_movement_source_idx ON stock_movement (source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX stock_movement_serial_idx ON stock_movement (serial_id, created_at) WHERE serial_id IS NOT NULL;
CREATE INDEX stock_movement_lot_idx ON stock_movement (lot_id) WHERE lot_id IS NOT NULL;
CREATE INDEX stock_movement_location_idx ON stock_movement (location_id) WHERE location_id IS NOT NULL;
CREATE INDEX stock_movement_unit_idx ON stock_movement (product_unit_id) WHERE product_unit_id IS NOT NULL;
CREATE INDEX stock_movement_reverses_idx ON stock_movement (reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX stock_movement_date_idx ON stock_movement (date, kind, variant_id, warehouse_id, direction, quantity, unit_cost);
CREATE INDEX stock_movement_kind_idx ON stock_movement (kind, direction, variant_id, date);

CREATE TABLE stock_serial_event (
  ${COMMON_COLUMNS_SQL},
  serial_id TEXT NOT NULL REFERENCES stock_serial (id),
  status TEXT NOT NULL CHECK (status IN ('in_stock', 'reserved', 'sold', 'in_custody', 'in_service', 'lost', 'scrapped', 'returned')),
  warehouse_id TEXT REFERENCES stock_warehouse (id),
  location_id TEXT REFERENCES stock_location (id),
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX stock_serial_event_idx ON stock_serial_event (serial_id, created_at);

CREATE TABLE stock_reservation (
  ${COMMON_COLUMNS_SQL},
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  variant_id TEXT NOT NULL REFERENCES product_variant (id),
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  released_at TEXT
);
CREATE UNIQUE INDEX stock_reservation_source_idx ON stock_reservation (source_type, source_id) WHERE deleted_at IS NULL;
CREATE INDEX stock_reservation_open_idx ON stock_reservation (variant_id, warehouse_id) WHERE released_at IS NULL AND quantity > 0 AND deleted_at IS NULL;

CREATE TABLE stock_balance (
  variant_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  location_key TEXT NOT NULL,
  lot_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (variant_id, warehouse_id, location_key, lot_key)
);
CREATE INDEX stock_balance_warehouse_idx ON stock_balance (warehouse_id, variant_id);
CREATE INDEX stock_balance_location_idx ON stock_balance (location_key, variant_id) WHERE location_key <> '';
CREATE INDEX stock_balance_lot_idx ON stock_balance (lot_key, variant_id, warehouse_id, quantity, reserved) WHERE lot_key <> '';

CREATE TABLE stock_summary (
  variant_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  value INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (length(currency) BETWEEN 3 AND 8),
  PRIMARY KEY (variant_id, warehouse_id)
);
CREATE INDEX stock_summary_warehouse_idx ON stock_summary (warehouse_id, quantity, value);
CREATE INDEX stock_summary_quantity_idx ON stock_summary (quantity);
CREATE INDEX stock_summary_value_idx ON stock_summary (value);

CREATE TABLE stock_item_total (
  variant_id TEXT NOT NULL PRIMARY KEY,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  value INTEGER NOT NULL DEFAULT 0,
  visible_quantity INTEGER NOT NULL DEFAULT 0,
  visible_reserved INTEGER NOT NULL DEFAULT 0,
  visible_value INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (length(currency) BETWEEN 3 AND 8)
);
CREATE INDEX stock_item_total_product_idx ON stock_item_total (product_id, quantity, value);
CREATE INDEX stock_item_total_visible_idx ON stock_item_total (visible_quantity);
CREATE INDEX stock_item_total_visible_value_idx ON stock_item_total (visible_value);

CREATE TABLE stock_daily (
  date TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  net INTEGER NOT NULL DEFAULT 0,
  issued INTEGER NOT NULL DEFAULT 0,
  consumed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, warehouse_id, variant_id)
);
CREATE INDEX stock_daily_variant_idx ON stock_daily (variant_id, warehouse_id, date);

CREATE TABLE stock_item_cost (
  variant_id TEXT NOT NULL PRIMARY KEY,
  avg_cost INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE stock_serial_state (
  serial_id TEXT NOT NULL PRIMARY KEY,
  status TEXT NOT NULL,
  warehouse_id TEXT,
  location_id TEXT
);
CREATE INDEX stock_serial_state_place_idx ON stock_serial_state (warehouse_id, status);
`;

/** The shipped virtual warehouses and reasons, with their fixed ids (stock extraction SÇ8). */
const seedRows = (db: SqlConnection): void => {
  const warehouse = db.prepare(
    `INSERT INTO stock_warehouse (id, version, created_at, updated_at, code, code_key, name, name_sort, kind, virtual_kind, sort)
     VALUES (?, 1, ?, ?, ?, ?, ?, ?, 'virtual', ?, ?)`
  );
  VIRTUAL_WAREHOUSES.forEach((row, index) => {
    warehouse.run(
      SEED_IDS.warehouses[index] as string,
      SEED_AT,
      SEED_AT,
      row.code,
      uniqueKey(row.code),
      row.name,
      sortKeyTr(row.name),
      row.kind,
      row.sort
    );
  });
  const reason = db.prepare(
    `INSERT INTO stock_reason (id, version, created_at, updated_at, scope, name, name_key, is_active)
     VALUES (?, 1, ?, ?, ?, ?, ?, 1)`
  );
  SEED_REASONS.forEach(([scope, name], index) => {
    reason.run(
      SEED_IDS.reasons[index] as string,
      SEED_AT,
      SEED_AT,
      scope,
      name,
      uniqueKey(name)
    );
  });
};

/**
 * Every step, in order: step `n` takes the tables from version `n - 1` to `n`. The tables and
 * the shipped rows are one step: no file was made before 1.0.0.
 */
const STOCK_SCHEMA_STEPS: readonly ModuleStep[] = [
  (db: SqlConnection): void => {
    db.exec(STOCK_SCHEMA_SQL);
    seedRows(db);
  },
];

/** The version this package's service expects. */
const STOCK_SCHEMA_VERSION = STOCK_SCHEMA_STEPS.length;

/**
 * Brings the module's tables to `STOCK_SCHEMA_VERSION` in one transaction, recorded in
 * `stock_schema` (`@handijitcom/data`'s `migrateModule`), after `migrateDataTables` and
 * `migrateProductSchema`. Idempotent; a file whose tables are newer throws `SchemaTooNewError` and
 * stays untouched.
 */
const migrateStockSchema = (
  db: SqlConnection,
  options: { transaction?: Transaction } = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "stock",
    steps: STOCK_SCHEMA_STEPS,
    ...(options.transaction === undefined
      ? {}
      : { transaction: options.transaction }),
  });

/** The version recorded in `stock_schema`, 0 before the first migration. */
const stockSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "stock");

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`, ORTAK §8): every engine declares it from here, so its name, layer, tables
 * and steps never drift between engines. Its tables reference `product`'s (`product_product`,
 * `product_variant`, `product_unit`), which migrate first (`after`).
 */
const STOCK_MODULE = Object.freeze({
  name: "stock",
  layer: "domain",
  tables: Object.freeze(Object.values(STOCK_TABLES)),
  steps: STOCK_SCHEMA_STEPS,
  after: Object.freeze(["product"]),
} as const);

export {
  STOCK_MODULE,
  migrateStockSchema,
  STOCK_SCHEMA_STEPS,
  STOCK_SCHEMA_SQL,
  STOCK_SCHEMA_VERSION,
  stockSchemaVersion,
};
