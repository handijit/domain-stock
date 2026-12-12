import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// The count core (stock extraction SÇ5; 1.x count.service's freeze, marks and difference):
// what moves while a count runs never counts as a difference.

let t: TestStock;
beforeEach(() => {
  t = openStock();
});
afterEach(() => t.close());

describe("count core", () => {
  it("freezes a scope, keeps marks in ledger order and gives the difference without what moved since", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const a = t.location(main, "A-01");
    const b = t.location(main, "B-01");
    const x = t.product("X");
    const y = t.product("Y");
    expect(t.stock.count.mark()).toBeNull();
    t.move({
      variantId: x.variantId,
      warehouseId: main,
      locationId: a,
      quantity: units(10),
    });
    t.move({
      variantId: y.variantId,
      warehouseId: main,
      locationId: b,
      quantity: units(4),
    });
    t.move({ variantId: x.variantId, warehouseId: other, quantity: units(3) });
    t.move({ variantId: y.variantId, warehouseId: main, quantity: units(1) });
    t.stock.post(null, [
      {
        variantId: y.variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    const frozen = t.stock.count.mark()!;
    const snapshot = t.stock.count.snapshot({ warehouseId: main });
    expect(
      snapshot.map((row) => [
        row.variantId,
        row.locationId,
        row.lotId,
        row.quantity,
      ])
    ).toEqual(
      [
        [x.variantId, a, null, units(10)],
        [y.variantId, b, null, units(4)],
      ].sort((left, right) => String(left[0]).localeCompare(String(right[0])))
    );
    expect(
      t.stock.count.snapshot({ warehouseId: main, variantIds: [x.variantId] })
    ).toHaveLength(1);
    expect(
      t.stock.count.snapshot({ warehouseId: main, locationIds: [b, null] })
    ).toHaveLength(1);
    // A sale while the count runs, before the shelf is read.
    const [sale] = t.stock.post(null, [
      {
        variantId: x.variantId,
        warehouseId: main,
        locationId: a,
        direction: -1,
        quantity: units(2),
        kind: "issue",
      },
    ]);
    const reading = t.stock.count.mark()!;
    expect(reading).toBe(sale);
    t.move({
      variantId: x.variantId,
      warehouseId: main,
      locationId: a,
      quantity: units(5),
    });
    expect(t.stock.count.isAfter(sale!, frozen)).toBe(true);
    expect(t.stock.count.isAfter(frozen, sale!)).toBe(false);
    expect(t.stock.count.isAfter(frozen, frozen)).toBe(false);
    expect(t.stock.count.isAfter(frozen, null)).toBe(true);
    const since = t.stock.count.movementsSince({
      warehouseId: main,
      after: frozen,
    });
    expect(since.map((row) => row.quantity)).toEqual([units(-2), units(5)]);
    const until = t.stock.count.movementsSince({
      warehouseId: main,
      after: frozen,
      until: reading,
    });
    expect(until).toEqual([
      expect.objectContaining({
        id: sale,
        variantId: x.variantId,
        locationId: a,
        lotId: null,
        quantity: units(-2),
      }),
    ]);
    expect(
      t.stock.count.movementsSince({ warehouseId: main, after: null }).length
    ).toBe(6);
    // Counted 7 on A-01: 10 frozen, 2 sold since: one is missing.
    const between = until.reduce((sum, row) => sum + row.quantity, 0);
    expect(
      t.stock.count.difference(units(7), units(10), between as never)
    ).toBe(units(-1));
    expect(() =>
      t.stock.count.isAfter("0193a3c4-7e21-7a3b-9c4d-0000000000ff", frozen)
    ).toThrow(TypeError);
  });
});
