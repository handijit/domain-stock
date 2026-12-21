import {
  createImportBatchStore,
  importBatchTableSql,
} from "@handijitcom/data/node";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { PRODUCT_FIELDS } from "@handijitcom/domain-product";
import { productRecord } from "@handijitcom/domain-product/sqlite";
import { defineRecord, serviceRecordOps } from "@handijitcom/engine-kit";
import type { RecordServiceImportStep } from "@handijitcom/engine-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ledgerInvariants } from "../../lib/testing";
import { openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// A card whose movements were all undone may go; one with a movement that stands may not. An
// import of cards with opening stock is taken back through engine-kit's and domain-product's own
// code, as an engine runs it.

const { code, name, unit, sale_price, on_hand } = PRODUCT_FIELDS;
const PRODUCT = defineRecord({
  id: "product",
  module: "catalog",
  class: "main",
  channel: "catalog.product",
  terms: { one: "product", many: "product.plural" },
  fields: {
    code,
    name,
    unit,
    sale_price,
    on_hand,
    opening: { kind: "number", label: "Açılış stoğu", scale: "qty4", min: 0 },
  },
  title: "name",
  list: {
    columns: [{ field: "code" }, { field: "on_hand", sortable: false }],
    defaultSort: { field: "code", direction: "asc" },
  },
  import: { key: "code" },
  export: false,
  print: false,
  permissions: { read: "catalog.read", write: "catalog.write" },
});

let t: TestStock;
let main: string;
beforeEach(() => {
  t = openStock();
  main = t.warehouse("ANA");
});
afterEach(() => t.close());

const openingOf = (productId: string) => ({
  type: "product.product",
  id: productId,
});

const openImport = () => {
  t.db.exec(
    importBatchTableSql().replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS")
  );
  const batchDb = {
    all: (sql: string, ...params: SqlValue[]) =>
      t.db.prepare(sql).all(...params),
    get: (sql: string, ...params: SqlValue[]) =>
      t.db.prepare(sql).get(...params),
    run: (sql: string, ...params: SqlValue[]) => {
      const { changes, lastInsertRowid } = t.db.prepare(sql).run(...params);
      return { changes: Number(changes), lastId: Number(lastInsertRowid) };
    },
  };
  const record = productRecord(t.data, t.card, {
    codePrefix: "P-",
    extra: {
      save: (productId, { values, card }) => {
        if (card === null && typeof values.opening === "number")
          t.stock.post(openingOf(productId), [
            {
              variantId: t.card.products.get(productId)!.variants[0]!.id,
              warehouseId: main,
              direction: 1,
              quantity: values.opening as never,
              kind: "opening",
              isManual: true,
            },
          ]);
      },
      undoInsert: (productId) => {
        t.stock.reverse(openingOf(productId));
      },
    },
  });
  const ops = serviceRecordOps(PRODUCT, record, {
    track: (_label, work) => t.data.transaction(work),
    transaction: (work) => t.data.transaction(work),
    batches: createImportBatchStore<RecordServiceImportStep>(batchDb as never),
  });
  return <T>(action: string, input: unknown): T =>
    ops[`catalog.product:${action}`]?.(input) as T;
};

describe("taking back an import of cards with opening stock", () => {
  it("removes a card whose only movements were undone, and keeps a used one", () => {
    const call = openImport();
    const { batchId } = call<{ batchId: number }>("import-commit", {
      fileName: "urunler.xlsx",
      rows: [
        ["F1", "Filtre", "5"],
        ["F2", "Balata", "3"],
        ["F3", "Silecek", null],
      ],
      mapping: { code: 0, name: 1, opening: 2 },
    });
    const idOf = (sku: string): string =>
      t.card.products.list({ query: sku }).rows[0]!.id;
    const used = idOf("F2");
    const variantId = t.card.products.get(used)!.variants[0]!.id;
    expect(t.onHand(variantId, main)).toBe(units(3));
    // F2 was sold from since: the undo of its opening would take stock below zero.
    t.stock.post({ type: "pos.cart", id: used }, [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    expect(call("import-undo", batchId)).toMatchObject({ done: 2 });
    expect(t.card.products.list().rows.map((row) => row.code)).toEqual(["F2"]);
    expect(t.onHand(variantId, main)).toBe(units(2));
    expect(
      ledgerInvariants(t.db, () => t.stock.verify(false), { forbid: true })
    ).toEqual([]);
  });

  it("keeps a card with a movement that stands beside the undone ones", () => {
    const { productId, variantId } = t.product("X");
    const receipt = (id: string) => ({ type: "test.receipt", id });
    const post = (id: string) =>
      t.stock.post(receipt(id), [
        {
          variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
        },
      ]);
    post("a");
    post("b");
    const refusal = () => t.card.products.remove([productId]).skipped[0];
    expect(refusal()?.reason).toBe("Hareketi var; pasif yapın.");
    t.stock.reverse(receipt("a"));
    expect(refusal()?.reason).toBe("Hareketi var; pasif yapın.");
    // Stock back at zero by a sale is a history to keep, not an undone one.
    const sale = { type: "pos.cart", id: "s" };
    t.stock.post(sale, [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    expect(refusal()?.reason).toBe("Hareketi var; pasif yapın.");
    t.stock.reverse(sale);
    t.stock.reverse(receipt("b"));
    expect(refusal()).toBeUndefined();
    expect(t.card.products.get(productId)).toBeNull();
  });
});
