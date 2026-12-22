import { describe, expect, test } from "vitest";

import * as pure from "../lib/index";
import * as react from "../lib/react";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

// The public surface of every entry, name for name (NPM_PACKAGE.md section 12): a name missing
// or added here is a breaking change or a new feature, never an accident.

const PURE_EXPORTS = [
  "ACCOUNT_TYPE",
  "COSTED_INBOUND_KINDS",
  "DEFAULT_ITEM_LABEL_SIZE",
  "DEFAULT_SHELF_LABEL_SIZE",
  "HELD_SERIAL_STATUSES",
  "IMEI_LENGTH",
  "ISSUABLE_LOT_STATUSES",
  "ITEM_LABEL_SIZES",
  "LOCATION_KINDS",
  "LOT_STATUSES",
  "MOVEMENT_KINDS",
  "MOVEMENT_KIND_RULES",
  "NEGATIVE_STOCK_POLICIES",
  "ONE_UNIT",
  "REASON_SCOPES",
  "SEED_REASONS",
  "SERIAL_FORMAT_RULES",
  "SERIAL_STATUSES",
  "SHELF_LABEL_SIZES",
  "STATUSES",
  "STOCK_TERMS",
  "STOCK_TEXTS",
  "StockError",
  "UNSELLABLE_LOCATION_KINDS",
  "VIRTUAL_KINDS",
  "VIRTUAL_WAREHOUSES",
  "WAREHOUSE_KINDS",
  "allocationKey",
  "averageIn",
  "averageOut",
  "fillText",
  "imeiMessage",
  "imeiProblem",
  "invalidFields",
  "isStockError",
  "isValidImei",
  "mergeStockTexts",
  "reviveStockError",
  "shelfWords",
  "stockValue",
  "termValues",
] as const;

const SQLITE_EXPORTS = [
  "SEED_IDS",
  "SELLABLE_LOCATION_SQL",
  "STOCK_MODULE",
  "STOCK_SCHEMA_SQL",
  "STOCK_SCHEMA_STEPS",
  "STOCK_SCHEMA_VERSION",
  "STOCK_TABLES",
  "createStockService",
  "migrateStockSchema",
  "seedReasonId",
  "stockItem",
  "stockSchemaVersion",
  "virtualWarehouseId",
] as const;

const REACT_EXPORTS = [
  "ItemLabelDialog",
  "STOCK_ITEM_TEXTS",
  "ShelfLabelDialog",
  "StockEntryDialog",
  "StockItemMovementTable",
  "StockItemPage",
  "StockItemStock",
  "StockItemSummary",
  "StockItemTextsProvider",
  "StockSettingsDialog",
  "useStockItemTexts",
] as const;

const TESTING_EXPORTS = ["ledgerInvariants", "seededRandom"] as const;

describe("public entry points", () => {
  test("should expose exactly the documented surface of each entry", () => {
    expect(Object.keys(pure).sort()).toEqual([...PURE_EXPORTS].sort());
    expect(Object.keys(sqlite).sort()).toEqual([...SQLITE_EXPORTS].sort());
    expect(Object.keys(react).sort()).toEqual([...REACT_EXPORTS].sort());
    expect(Object.keys(testing).sort()).toEqual([...TESTING_EXPORTS].sort());
  });

  test("should work through the barrels", () => {
    expect(pure.ACCOUNT_TYPE).toBe("party.account");
    expect(pure.isValidImei("490154203237518")).toBe(true);
    expect(pure.VIRTUAL_WAREHOUSES).toHaveLength(4);
    expect(pure.SEED_REASONS).toHaveLength(29);
    expect(sqlite.STOCK_SCHEMA_VERSION).toBe(1);
    expect(sqlite.virtualWarehouseId("transit")).toBe(
      sqlite.SEED_IDS.warehouses[0]
    );
    expect(sqlite.seedReasonId("count", "Sayım hatası")).toBe(
      sqlite.SEED_IDS.reasons[0]
    );
    const random = testing.seededRandom(1);
    expect(random()).toBe(testing.seededRandom(1)());
  });
});
