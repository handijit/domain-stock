import { DatabaseSync } from "node:sqlite";

import {
  migrateDataTables,
  migrateModule,
  moduleSchemaVersion,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import {
  STOCK_MODULE,
  STOCK_SCHEMA_VERSION,
  STOCK_TABLES,
} from "../../lib/sqlite";

describe("STOCK_MODULE", () => {
  test("should declare the module an engine's migration chain takes, frozen", () => {
    expect(STOCK_MODULE.name).toBe("stock");
    expect(STOCK_MODULE.layer).toBe("domain");
    expect(STOCK_MODULE.after).toEqual(["product"]);
    expect(STOCK_MODULE.tables).toEqual(Object.values(STOCK_TABLES));
    expect(STOCK_MODULE.steps).toHaveLength(STOCK_SCHEMA_VERSION);
    expect(
      STOCK_MODULE.tables.every((table) => table.prefix === "stock_")
    ).toBe(true);
    for (const part of [STOCK_MODULE, STOCK_MODULE.tables, STOCK_MODULE.after])
      expect(Object.isFrozen(part)).toBe(true);
  });

  test("should bring a new file to the package's version with its steps", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(
      migrateModule(db, { name: STOCK_MODULE.name, steps: STOCK_MODULE.steps })
    ).toEqual({ from: 0, to: STOCK_SCHEMA_VERSION });
    expect(moduleSchemaVersion(db, "stock")).toBe(STOCK_SCHEMA_VERSION);
    db.close();
  });
});
