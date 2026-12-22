import { uniqueKey } from "@handijitcom/data";
import { productSearchText } from "@handijitcom/domain-product/sqlite";
import { sortKeyTr } from "@handijitcom/tr";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openStock, unit, units } from "../support/db";
import type { TestStock } from "../support/db";

// The budgets of PLAN §8.3 and stock extraction §9 at a volume a unit test can build quickly: a
// list page 300 ms, a movement written with its summaries 30 ms, an availability or an
// allocation 50 ms; and the query plans that keep them at any volume (an index walk, never a sort
// of the whole ledger). The program's perf gate measures the budgets themselves at the
// specification's 5 000 000 movements; here each one is allowed ten times over, so a busy test
// machine never fails the suite while a lost index (orders of magnitude) still does.

const PRODUCTS = 20_000;
const MOVEMENTS = 200_000;
const WAREHOUSES = 5;

const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");

let t: TestStock;
let warehouses: string[];
let firstVariant: string;

const build = () => {
  t = openStock();
  const { db } = t;
  warehouses = Array.from({ length: WAREHOUSES }, (_, index) =>
    t.warehouse(`D${String(index)}`)
  );
  const locations = warehouses.map((warehouseId) =>
    Array.from({ length: 20 }, (_, index) =>
      t.location(warehouseId, `A-${String(index).padStart(2, "0")}`)
    )
  );
  const at = "2026-11-01T07:00:00.000Z";
  const product = db.prepare(
    `INSERT INTO product_product (id, version, created_at, updated_at, code, code_key, name, name_sort, base_unit_id, search)
     VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const variant = db.prepare(
    `INSERT INTO product_variant (id, version, created_at, updated_at, product_id, sku, sku_key) VALUES (?, 1, ?, ?, ?, ?, ?)`
  );
  const movement = db.prepare(
    `INSERT INTO stock_movement (id, version, created_at, updated_at, occurred_at, date, variant_id, warehouse_id,
       location_id, direction, quantity, entered_quantity, unit_cost, avg_cost_after, kind)
     VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.exec("BEGIN");
  const variants: string[] = [];
  for (let index = 0; index < PRODUCTS; index += 1) {
    const productId = `0193a3c4-7e21-7a3b-8000-${hex(index, 12)}`;
    const variantId = `0193a3c4-7e21-7a3b-9000-${hex(index, 12)}`;
    const code = `U${String(index).padStart(6, "0")}`;
    const name = `Ürün ${String(index)}`;
    product.run(
      productId,
      at,
      at,
      code,
      uniqueKey(code),
      name,
      sortKeyTr(name),
      unit("adet"),
      productSearchText({ code, name, brand: "", custom_search: "" })
    );
    variant.run(variantId, at, at, productId, code, uniqueKey(code));
    variants.push(variantId);
  }
  const base = Date.parse("2026-01-01T00:00:00Z");
  for (let index = 0; index < MOVEMENTS; index += 1) {
    const created = new Date(base + index * 60_000).toISOString();
    const warehouse = index % WAREHOUSES;
    const inbound = index % 3 !== 2;
    movement.run(
      `0193a3c4-7e21-7a3b-a${hex(index >> 12, 3)}-${hex(index, 12)}`,
      created,
      created,
      created,
      created.slice(0, 10),
      variants[index % PRODUCTS] as string,
      warehouses[warehouse] as string,
      locations[warehouse]?.[index % 20] as string,
      inbound ? 1 : -1,
      units(inbound ? 5 : 2),
      units(inbound ? 5 : 2),
      10_000,
      10_000,
      inbound ? "receipt" : "issue"
    );
  }
  db.exec("COMMIT");
  firstVariant = variants[0] as string;
  t.stock.rebuild();
  db.exec("ANALYZE");
};

/** A budget with the headroom a shared test machine needs. */
const budget = (ms: number): number => ms * 10;

const timed = <T>(work: () => T): { value: T; ms: number } => {
  const start = performance.now();
  const value = work();
  return { value, ms: performance.now() - start };
};

describe(`perf at ${String(PRODUCTS)} items and ${String(MOVEMENTS)} movements`, () => {
  beforeAll(build, 120_000);
  afterAll(() => t.close());

  const plan = (sql: string, ...params: (string | number)[]): string =>
    (
      t.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as {
        detail: string;
      }[]
    )
      .map((row) => row.detail)
      .join("\n");

  // Its own budget is above vitest's 5 s, which a busy machine passes.
  it("rebuilds and checks the derived tables", { timeout: 60_000 }, () => {
    const { value, ms } = timed(() => t.stock.verify(false));
    expect(value.differences).toBe(0);
    expect(ms).toBeLessThan(budget(20_000));
  });

  it("reads a first page of the stock list in 300 ms, every grouping and order", () => {
    for (const groupBy of ["variant", "warehouse", "location"] as const)
      for (const sort of ["name", "code", "quantity", "value"] as const) {
        const { value, ms } = timed(() =>
          t.stock.queries.status({
            groupBy,
            sort,
            filter: "in_stock",
            limit: 50,
          })
        );
        expect(value.rows, `${groupBy} ${sort}`).toHaveLength(50);
        expect(ms, `${groupBy} ${sort}`).toBeLessThan(budget(300));
      }
    const page = t.stock.queries.status({ groupBy: "warehouse", limit: 50 });
    const { ms } = timed(() =>
      t.stock.queries.status({
        groupBy: "warehouse",
        limit: 50,
        after: page.next,
      })
    );
    expect(ms).toBeLessThan(budget(300));
  });

  it("reads the newest movements in 300 ms from the ledger's order index", () => {
    const { value, ms } = timed(() => t.stock.queries.movements({ limit: 50 }));
    expect(value.rows).toHaveLength(50);
    expect(ms).toBeLessThan(budget(300));
    const card = timed(() =>
      t.stock.queries.movements({
        variantId: firstVariant,
        warehouseId: warehouses[0],
        limit: 50,
      })
    );
    expect(card.ms).toBeLessThan(budget(300));
    expect(
      plan(
        "SELECT m.* FROM stock_movement m WHERE m.warehouse_id NOT IN (SELECT id FROM stock_warehouse WHERE virtual_kind IS NOT NULL) ORDER BY m.created_at DESC, m.id DESC LIMIT 51"
      )
    ).toMatch(/stock_movement_order_idx/);
    expect(
      plan(
        "SELECT * FROM stock_movement WHERE variant_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        firstVariant
      )
    ).toMatch(/stock_movement_variant_idx/);
  });

  it("writes a movement with every summary in 30 ms, and answers availability in 50 ms", () => {
    const warehouseId = warehouses[0] as string;
    const write = timed(() =>
      t.stock.post(
        { type: "perf.doc", id: "0193a3c4-7e21-7a3b-9c4d-0000000000d1" },
        [
          {
            variantId: firstVariant,
            warehouseId,
            direction: 1,
            quantity: units(1),
            unitCost: 20_000 as never,
            kind: "receipt",
          },
        ]
      )
    );
    expect(write.ms).toBeLessThan(budget(30));
    const reverse = timed(() =>
      t.stock.reverse({
        type: "perf.doc",
        id: "0193a3c4-7e21-7a3b-9c4d-0000000000d1",
      })
    );
    expect(reverse.ms).toBeLessThan(budget(30));
    expect(
      timed(() => t.stock.available(firstVariant, warehouseId)).ms
    ).toBeLessThan(budget(50));
    expect(
      timed(() => t.stock.sellable(firstVariant, warehouseId)).ms
    ).toBeLessThan(budget(50));
    expect(
      timed(() =>
        t.stock.allocate({
          variantId: firstVariant,
          warehouseId,
          quantity: units(1),
        })
      ).ms
    ).toBeLessThan(budget(50));
    expect(timed(() => t.stock.count.mark()).ms).toBeLessThan(budget(50));
  });
});
