// The stock ledger over a program's node:sqlite file: table declarations, migrations and the
// service face. The list below IS the entry's public contract; this file holds no logic.
import type { Goods } from "./sqlite/goods";
import type { MovedRow, SnapshotRow } from "./sqlite/count";
import { SEED_IDS, seedReasonId, virtualWarehouseId } from "./sqlite/fixed-ids";
import { SELLABLE_LOCATION_SQL } from "./sqlite/ledger";
import type { LocationMoveResult } from "./sqlite/moves";
import type {
  MovementListRow,
  SlowMover,
  StatusPage,
  StatusRow,
  StatusTotals,
} from "./sqlite/queries";
import {
  STOCK_MODULE,
  migrateStockSchema,
  STOCK_SCHEMA_SQL,
  STOCK_SCHEMA_STEPS,
  STOCK_SCHEMA_VERSION,
  stockSchemaVersion,
} from "./sqlite/schema";
import { createStockService } from "./sqlite/service";
import type { StockService, StockServiceOptions } from "./sqlite/service";
import { stockItem } from "./sqlite/stock-item";
import type { StockItem, StockItemOptions } from "./sqlite/stock-item";
import { STOCK_TABLES } from "./sqlite/tables";

export {
  STOCK_MODULE,
  createStockService,
  migrateStockSchema,
  SEED_IDS,
  seedReasonId,
  SELLABLE_LOCATION_SQL,
  STOCK_SCHEMA_SQL,
  STOCK_SCHEMA_STEPS,
  STOCK_SCHEMA_VERSION,
  STOCK_TABLES,
  stockItem,
  stockSchemaVersion,
  virtualWarehouseId,
};
export type {
  Goods,
  LocationMoveResult,
  MovedRow,
  MovementListRow,
  SlowMover,
  SnapshotRow,
  StatusPage,
  StatusRow,
  StatusTotals,
  StockItem,
  StockItemOptions,
  StockService,
  StockServiceOptions,
};
export type { SubjectMove, SubjectMover } from "./sqlite/subject-move";
