import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { StatusQueryInput } from "../../lib";
import { DAY, NOW, lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";
import { sampleBusiness } from "../support/world";

// The read side and the summaries the ledger keeps (1.x tests/unit/engine/stock-summary.test.ts
// and slow-movers.test.ts at the ledger's level): the ledger keeps them, a check finds them
// wrong, a repair builds them again, and the stock list read from them pages, counts and sorts
// the same rows whichever way it is asked.

let t: TestStock;
let world: ReturnType<typeof sampleBusiness>;
beforeAll(() => {
  t = openStock();
  world = sampleBusiness(t);
});
afterAll(() => t.close());

describe("stock summaries", () => {
  it("agree with the balances and the ledger after the sample business", () => {
    expect(t.stock.verify(false).differences).toBe(0);
    const count = (table: string) =>
      (
        t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
          n: number;
        }
      ).n;
    for (const table of [
      "stock_summary",
      "stock_item_total",
      "stock_daily",
      "stock_item_cost",
      "stock_serial_state",
    ])
      expect(count(table), table).toBeGreaterThan(0);
  });

  it("are found wrong by the check and rebuilt by the repair, whole or by variant", () => {
    t.db.exec("UPDATE stock_summary SET quantity = quantity + 1");
    t.db.exec(
      "DELETE FROM stock_item_total WHERE rowid IN (SELECT rowid FROM stock_item_total LIMIT 1)"
    );
    t.db.exec("UPDATE stock_daily SET issued = issued + 5");
    t.db.exec("UPDATE stock_item_cost SET avg_cost = avg_cost + 1");
    t.db.exec("UPDATE stock_serial_state SET status = 'lost'");
    t.db.exec(
      "DELETE FROM stock_serial_state WHERE rowid IN (SELECT rowid FROM stock_serial_state LIMIT 1)"
    );
    t.db.exec(
      "INSERT INTO stock_serial_state (serial_id, status) VALUES ('0193a3c4-7e21-7a3b-9c4d-0000000000ff', 'sold')"
    );
    const found = t.stock.verify(false);
    expect(found.differences).toBeGreaterThan(0);
    expect(found.rebuilt).toBe(false);
    expect(t.stock.verify(true).rebuilt).toBe(true);
    expect(t.stock.verify(false)).toMatchObject({
      differences: 0,
      rebuilt: false,
    });
    t.db.exec(
      `UPDATE stock_balance SET quantity = quantity + 1 WHERE variant_id = '${world.pen.variantId}'`
    );
    expect(t.stock.verify(false).differences).toBeGreaterThan(0);
    t.stock.rebuild([world.pen.variantId]);
    expect(t.stock.verify(false).differences).toBe(0);
    t.stock.rebuild();
    expect(t.stock.verify(false).differences).toBe(0);
    t.db.exec("UPDATE stock_serial_state SET location_id = 'x'");
    t.stock.rebuild([world.phone.variantId]);
    expect(t.stock.verify(false).differences).toBe(0);
  });

  const inputs = (): StatusQueryInput[] =>
    (
      ["variant", "warehouse", "location", "lot", "location_lot"] as const
    ).flatMap((groupBy) =>
      (["in_stock", "all", "critical", "negative", "zero"] as const).flatMap(
        (filter) =>
          (["name", "code", "quantity", "value", "expiry"] as const).flatMap(
            (sort) =>
              (["asc", "desc"] as const).flatMap((direction) =>
                [null, "main"].map((warehouse) => ({
                  groupBy,
                  filter,
                  sort,
                  direction,
                  ...(warehouse === null ? {} : { warehouseId: world.main }),
                }))
              )
          )
      )
    );

  it("pages by keyset to the same rows the whole list and the totals give", () => {
    for (const input of inputs()) {
      const label = JSON.stringify(input);
      const all = t.stock.queries.status({ ...input, limit: 1000 });
      expect(all.next, label).toBeNull();
      const totals = t.stock.queries.totals(input);
      expect(totals.total, label).toBe(all.rows.length);
      expect(totals.quantity, label).toBe(
        all.rows.reduce((sum, row) => sum + row.quantity, 0)
      );
      expect(totals.value, label).toBe(
        all.rows.reduce((sum, row) => sum + row.value, 0)
      );
      const keys = all.rows.map((row) =>
        [row.variantId, row.warehouseId, row.locationId, row.lotId].join("|")
      );
      expect(new Set(keys).size, label).toBe(keys.length);
      const paged: string[] = [];
      let after = null;
      for (;;) {
        const page = t.stock.queries.status({ ...input, limit: 2, after });
        paged.push(
          ...page.rows.map((row) =>
            [row.variantId, row.warehouseId, row.locationId, row.lotId].join(
              "|"
            )
          )
        );
        if (page.next === null) break;
        after = page.next;
      }
      expect(paged, label).toEqual(keys);
    }
  });

  it("lists the lots with a date first, earliest first, and the same list backwards", () => {
    const asc = t.stock.queries.status({
      groupBy: "lot",
      sort: "expiry",
      filter: "in_stock",
    }).rows;
    const desc = t.stock.queries.status({
      groupBy: "lot",
      sort: "expiry",
      filter: "in_stock",
      direction: "desc",
    }).rows;
    const dated = asc.filter((row) => row.expiresOn !== null);
    expect(dated.map((row) => row.expiresOn)).toEqual([
      "2026-11-20",
      "2027-01-10",
    ]);
    expect(asc.slice(0, dated.length)).toEqual(dated);
    expect(desc.map((row) => row.cursor)).toEqual(
      asc.map((row) => row.cursor).reverse()
    );
  });

  it("shows an item below its minimum in a warehouse it never moved in, and the critical sums", () => {
    const critical = t.stock.queries.status({
      filter: "critical",
      groupBy: "warehouse",
    }).rows;
    expect(
      critical.map((row) => [
        row.variantId,
        row.warehouseId,
        row.quantity,
        row.minQty,
        row.isCritical,
      ])
    ).toEqual([
      [world.paper.variantId, world.spare, 0, units(5), true],
      [world.pen.variantId, world.main, units(85), units(100), true],
    ]);
    expect(
      t.stock.queries
        .status({ filter: "critical", groupBy: "variant" })
        .rows.map((row) => row.variantId)
    ).toEqual([world.pen.variantId]);
    // An item that never moved is a row of zeros with "all" and "zero".
    expect(
      t.stock.queries
        .status({ filter: "zero", groupBy: "variant" })
        .rows.map((row) => row.variantId)
    ).toContain(world.idle.variantId);
    expect(
      t.stock.queries.status({
        productIds: [world.idle.productId],
        filter: "all",
      }).rows
    ).toEqual([
      expect.objectContaining({
        variantId: world.idle.variantId,
        warehouseId: null,
        quantity: 0,
        value: 0,
      }),
    ]);
  });

  it("filters by a product search and a group with everything under it", () => {
    const byGroup = t.stock.queries.status({
      groupId: world.office,
      groupBy: "variant",
      filter: "all",
    }).rows;
    expect(byGroup.map((row) => row.productId).sort()).toEqual(
      [world.pen.productId, world.paper.productId].sort()
    );
    expect(
      t.stock.queries.status({ productIds: [], filter: "all" }).rows
    ).toEqual([]);
  });

  it("values the visible stock: real, on the way and in custody", () => {
    const pen = t.stock.queries.status({
      productIds: [world.pen.productId],
      groupBy: "variant",
    }).rows[0]!;
    // 85 in Merkez and 6 in custody at the average of 2,80 TL.
    expect(t.stock.averageCost(world.pen.variantId)).toBe(lira(2.8));
    expect(pen).toMatchObject({
      quantity: units(91),
      reserved: units(5),
      available: units(86),
      value: 25_480,
    });
  });

  it("refuses a page size it cannot give and a cursor of another order", () => {
    expect(() => t.stock.queries.status({ limit: 0 })).toThrow(RangeError);
    expect(() => t.stock.queries.status({ after: ["x"] })).toThrow(TypeError);
    expect(() => t.stock.queries.movements({ after: ["x"] })).toThrow(
      TypeError
    );
    expect(() => t.stock.queries.movements({ limit: 1001 })).toThrow(
      RangeError
    );
  });
});

describe("the movement list", () => {
  it("lists the newest first by keyset, with a stock card's running balance", () => {
    const all = t.stock.queries.movements({
      variantId: world.pen.variantId,
      warehouseId: world.main,
      limit: 100,
    }).rows;
    expect(all[0]?.balanceAfter).toBe(units(85));
    expect(all.at(-1)?.balanceAfter).toBe(units(40));
    const paged: string[] = [];
    let after = null;
    for (;;) {
      const page = t.stock.queries.movements({
        variantId: world.pen.variantId,
        warehouseId: world.main,
        limit: 3,
        after,
      });
      paged.push(...page.rows.map((row) => row.id));
      if (page.next === null) break;
      after = page.next;
    }
    expect(paged).toEqual(all.map((row) => row.id));
  });

  it("filters by product, kind and day, and leaves the virtual side out unless asked", () => {
    const pens = t.stock.queries.movements({
      productId: world.pen.productId,
      limit: 100,
    }).rows;
    expect(pens.every((row) => row.variantId === world.pen.variantId)).toBe(
      true
    );
    expect(pens.some((row) => row.kind === "consumption")).toBe(false);
    expect(pens.every((row) => row.balanceAfter === null)).toBe(true);
    const custody = t.stock.queries.movements({
      warehouseId: t.stock.warehouses.virtual("custody"),
      kind: "consumption",
      from: "2026-11-10",
      to: "2026-11-10",
    }).rows;
    expect(
      custody.map((row) => [row.quantity, row.attributedWarehouseId])
    ).toEqual([[units(4), world.main]]);
    expect(t.stock.queries.movements({ from: "2030-01-01" }).rows).toEqual([]);
  });
});

describe("the figures the reports start from", () => {
  it("gives a variant's stock by lot, the first to expire first", () => {
    expect(
      t.stock.queries
        .byLot(world.milk.variantId)
        .map((row) => [row.lotNo, row.warehouseId, row.quantity, row.status])
    ).toEqual([
      ["L1", world.main, units(12), "released"],
      ["L3", world.shop, units(6), "released"],
      ["L2", world.main, units(3), "released"],
    ]);
    expect(
      t.stock.queries
        .byLot(world.milk.variantId, world.shop)
        .map((row) => row.lotNo)
    ).toEqual(["L3"]);
  });

  it("gives the kept days of a range", () => {
    const days = t.stock.queries.daily({
      from: "2026-11-10",
      to: "2026-11-10",
      variantIds: [world.pen.variantId],
      warehouseId: world.main,
    });
    // In 100, out 10 to custody (4 consumed), 15 sold and taken back, 5 sold.
    expect(days).toEqual([
      {
        date: "2026-11-10",
        warehouseId: world.main,
        variantId: world.pen.variantId,
        net: units(85),
        issued: units(5),
        consumed: units(4),
      },
    ]);
    expect(
      t.stock.queries.daily({ from: "2026-01-01", to: "2026-12-31" }).length
    ).toBeGreaterThan(1);
  });
});

describe("slow movers", () => {
  it("lists what a warehouse has not sold; a sale in another warehouse is not its own", () => {
    const s = openStock({}, { start: Date.parse("2025-11-01T09:00:00Z") });
    const main = s.warehouse("MRK");
    const shop = s.warehouse("SUBE");
    const { variantId, productId } = s.product("X");
    s.move({
      variantId,
      warehouseId: shop,
      quantity: units(50),
      unitCost: lira(10),
    });
    s.move({
      variantId,
      warehouseId: main,
      quantity: units(50),
      unitCost: lira(10),
    });
    s.advance(Date.UTC(2026, 10, 5, 9) - Date.parse("2025-11-01T09:00:00Z"));
    s.stock.post(null, [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    const inShop = s.stock.queries.slowMovers({
      days: 90,
      today: "2026-11-10",
      warehouseId: shop,
    });
    expect(inShop).toEqual([
      {
        variantId,
        productId,
        onHand: units(50),
        value: 50_000,
        lastOutDate: null,
        daysSinceOut: null,
        lastInDate: "2025-11-01",
      },
    ]);
    expect(
      s.stock.queries.slowMovers({
        days: 90,
        today: "2026-11-10",
        warehouseId: main,
      })
    ).toEqual([]);
    expect(
      s.stock.queries.slowMovers({ days: 90, today: "2026-11-10" })
    ).toEqual([]);
    // Two years on, the sale is old.
    expect(
      s.stock.queries.slowMovers({ days: 90, today: "2028-11-10" })[0]
    ).toMatchObject({
      lastOutDate: "2026-11-05",
      daysSinceOut: 736,
    });
    s.close();
  });

  it("does not count a cancelled sale, and counts a custody consumption for the warehouse it left", () => {
    const s = openStock({}, { start: NOW - 400 * DAY });
    const main = s.warehouse("MRK");
    const { variantId } = s.product("Y");
    s.move({
      variantId,
      warehouseId: main,
      quantity: units(10),
      unitCost: lira(10),
    });
    s.advance(395 * DAY);
    const sale = {
      type: "sales.document",
      id: "0193a3c4-7e21-7a3b-9c4d-00000000d0c1",
    };
    s.stock.post(sale, [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    s.stock.reverse(sale);
    expect(s.stock.queries.slowMovers({ days: 90 })).toMatchObject([
      { variantId, lastOutDate: null, onHand: units(10) },
    ]);
    const custody = s.stock.warehouses.virtual("custody");
    s.stock.post(null, [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(2),
        kind: "custody_out",
      },
      {
        variantId,
        warehouseId: custody,
        direction: 1,
        quantity: units(2),
        kind: "custody_out",
      },
    ]);
    s.stock.post(null, [
      {
        variantId,
        warehouseId: custody,
        direction: -1,
        quantity: units(1),
        kind: "consumption",
        attributedWarehouseId: main,
      },
    ]);
    expect(s.stock.queries.slowMovers({ days: 90, warehouseId: main })).toEqual(
      []
    );
    expect(s.stock.queries.slowMovers({ days: 90 })).toEqual([]);
    s.close();
  });
});
