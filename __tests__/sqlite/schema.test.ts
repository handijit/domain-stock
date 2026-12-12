import { DatabaseSync } from "node:sqlite";

import { columnsOf } from "@handijitcom/data";
import {
  migrateDataTables,
  savepointTransaction,
} from "@handijitcom/data/sqlite";
import { migrateProductSchema } from "@handijitcom/domain-product/sqlite";
import { sortKeyTr } from "@handijitcom/tr";
import { describe, expect, test } from "vitest";

import { SEED_REASONS, VIRTUAL_WAREHOUSES } from "../../lib";
import {
  migrateStockSchema,
  SEED_IDS,
  STOCK_SCHEMA_SQL,
  STOCK_SCHEMA_STEPS,
  STOCK_SCHEMA_VERSION,
  STOCK_TABLES,
  stockSchemaVersion,
} from "../../lib/sqlite";

const fresh = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migrateProductSchema(db);
  return db;
};

describe("the module's tables", () => {
  test("should be one step, recorded, idempotent, inside a host's transaction too", () => {
    expect(STOCK_SCHEMA_STEPS).toHaveLength(1);
    expect(STOCK_SCHEMA_VERSION).toBe(1);
    const db = fresh();
    expect(stockSchemaVersion(db)).toBe(0);
    expect(migrateStockSchema(db)).toEqual({ from: 0, to: 1 });
    expect(migrateStockSchema(db)).toEqual({ from: 1, to: 1 });
    expect(stockSchemaVersion(db)).toBe(1);
    db.close();
    const hosted = fresh();
    expect(
      migrateStockSchema(hosted, {
        transaction: savepointTransaction(hosted),
      })
    ).toEqual({ from: 0, to: 1 });
    hosted.close();
  });

  test("should make exactly the columns the table declarations name", () => {
    const db = fresh();
    migrateStockSchema(db);
    for (const table of Object.values(STOCK_TABLES)) {
      const actual = (
        db.prepare(`PRAGMA table_info(${table.name})`).all() as {
          name: string;
        }[]
      )
        .map((column) => column.name)
        .sort();
      expect(actual, table.name).toEqual(Object.keys(columnsOf(table)).sort());
    }
    db.close();
  });

  test("should ship the virtual warehouses and the reasons on fixed ids", () => {
    const db = fresh();
    migrateStockSchema(db);
    expect(
      db
        .prepare(
          "SELECT id, code, name, name_sort, kind, virtual_kind, sort, created_at FROM stock_warehouse ORDER BY sort"
        )
        .all()
        .map((row) => ({ ...row }))
    ).toEqual(
      VIRTUAL_WAREHOUSES.map((row, index) => ({
        id: SEED_IDS.warehouses[index],
        code: row.code,
        name: row.name,
        name_sort: sortKeyTr(row.name),
        kind: "virtual",
        virtual_kind: row.kind,
        sort: row.sort,
        created_at: "1970-01-01T00:00:00.000Z",
      }))
    );
    expect(
      db
        .prepare("SELECT id, scope, name FROM stock_reason ORDER BY rowid")
        .all()
        .map((row) => ({ ...row }))
    ).toEqual(
      SEED_REASONS.map(([scope, name], index) => ({
        id: SEED_IDS.reasons[index],
        scope,
        name,
      }))
    );
    db.close();
  });

  test("should take a supplier only as a party account", () => {
    expect(STOCK_SCHEMA_SQL).toContain(
      "supplier_type TEXT CHECK (supplier_type IS NULL OR supplier_type = 'party.account')"
    );
  });
});
