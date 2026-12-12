import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { allocationKey, isStockError } from "../../lib";
import type { WarehouseId } from "../../lib";
import { openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// Where an outbound quantity comes from (1.x document.service `allocate`), what may be sold
// (sellable-shelves.test.ts) and what reservations hold (reserve-guard.test.ts, at this level).

let t: TestStock;
let A: WarehouseId;
beforeEach(() => {
  t = openStock();
  A = t.warehouse("A");
});
afterEach(() => t.close());

const line = {
  type: "sales.mp_order_line",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000011e1",
};
const line2 = {
  type: "sales.mp_order_line",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000011e2",
};

describe("allocate", () => {
  it("takes from the default location first, then the others by code; a named one only", () => {
    const { variantId } = t.product("P");
    const b = t.location(A, "B-01");
    const c = t.location(A, "C-01");
    t.move({ variantId, warehouseId: A, locationId: c, quantity: units(2) });
    t.move({ variantId, warehouseId: A, locationId: b, quantity: units(2) });
    t.move({ variantId, warehouseId: A, quantity: units(1) });
    expect(
      t.stock.allocate({ variantId, warehouseId: A, quantity: units(4) }).parts
    ).toEqual([
      { locationId: null, lotId: null, quantity: units(1) },
      { locationId: b, lotId: null, quantity: units(2) },
      { locationId: c, lotId: null, quantity: units(1) },
    ]);
    t.stock.policies.save({ variantId, warehouseId: A, defaultLocationId: c });
    expect(
      t.stock.allocate({ variantId, warehouseId: A, quantity: units(3) })
        .parts[0]
    ).toEqual({
      locationId: c,
      lotId: null,
      quantity: units(2),
    });
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(3),
        locationId: b,
      })
    ).toEqual({
      parts: [{ locationId: b, lotId: null, quantity: units(2) }],
      missing: units(1),
      onHand: units(2),
    });
  });

  it("never takes from a return, quarantine or receiving location for a sale; a supplier return takes those first", () => {
    const { variantId } = t.product("P");
    const quarantine = t.location(A, "A-1", "quarantine");
    const pick = t.location(A, "B-1", "pick");
    t.move({
      variantId,
      warehouseId: A,
      locationId: quarantine,
      quantity: units(3),
    });
    t.move({ variantId, warehouseId: A, locationId: pick, quantity: units(5) });
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(6),
        sellableOnly: true,
      })
    ).toEqual({
      parts: [{ locationId: pick, lotId: null, quantity: units(5) }],
      missing: units(1),
      onHand: units(5),
    });
    expect(t.stock.sellable(variantId, A)).toBe(units(5));
    expect(t.stock.available(variantId, A)).toBe(units(8));
    expect(t.stock.unsellableLocation(quarantine)).toEqual({ code: "A-1" });
    expect(t.stock.unsellableLocation(pick)).toBeNull();
    expect(t.stock.unsellableLocation(null)).toBeNull();
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(4),
        returning: true,
      }).parts
    ).toEqual([
      { locationId: quarantine, lotId: null, quantity: units(3) },
      { locationId: pick, lotId: null, quantity: units(1) },
    ]);
    // Naming the quarantine location takes from it.
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(1),
        sellableOnly: true,
        locationId: quarantine,
      }).parts
    ).toEqual([{ locationId: quarantine, lotId: null, quantity: units(1) }]);
  });

  it("takes lots by the rule, never a blocked or a too-short one, and counts what earlier lines took", () => {
    const { productId, variantId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "best_before",
      issueRule: "fifo",
    });
    const add = (lotNo: string, expiresOn: string | null, quantity: number) => {
      const lotId = t.stock.lots.getOrCreate({ productId, lotNo, expiresOn });
      t.move({ variantId, warehouseId: A, lotId, quantity: units(quantity) });
      return lotId;
    };
    const first = add("FIRST", "2027-06-01", 2);
    const second = add("SECOND", "2027-01-01", 2);
    const blocked = add("BLOCKED", "2026-12-01", 2);
    t.stock.lots.setStatus([blocked], "blocked");
    // FIFO: the first in, whatever expires first.
    const taken = new Map<string, number>();
    expect(
      t.stock.allocate({ variantId, warehouseId: A, quantity: units(3), taken })
        .parts
    ).toEqual([
      { locationId: null, lotId: first, quantity: units(2) },
      { locationId: null, lotId: second, quantity: units(1) },
    ]);
    expect(taken.get(allocationKey(variantId, null, second))).toBe(units(1));
    expect(
      t.stock.allocate({ variantId, warehouseId: A, quantity: units(3), taken })
    ).toEqual({
      parts: [{ locationId: null, lotId: second, quantity: units(1) }],
      missing: units(2),
      onHand: units(1),
    });
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(1),
        rule: "fefo",
      }).parts[0]?.lotId
    ).toBe(second);
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(4),
        minExpiresOn: "2027-03-01",
      })
    ).toMatchObject({
      parts: [{ lotId: first, quantity: units(2) }],
      missing: units(2),
    });
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(1),
        lotId: blocked,
      }).parts
    ).toEqual([{ locationId: null, lotId: blocked, quantity: units(1) }]);
    // A supplier return takes any lot but a destroyed one, the first to expire first.
    t.stock.lots.setStatus([second], "destroyed");
    expect(
      t.stock
        .allocate({
          variantId,
          warehouseId: A,
          quantity: units(6),
          returning: true,
        })
        .parts.map((part) => part.lotId)
    ).toEqual([blocked, first]);
  });

  it("never takes an expired use-by lot, and refuses a variant that is gone", () => {
    const { productId, variantId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const old = t.stock.lots.getOrCreate({
      productId,
      lotNo: "OLD",
      expiresOn: "2026-11-01",
    });
    t.move({ variantId, warehouseId: A, lotId: old, quantity: units(2) });
    expect(
      t.stock.allocate({ variantId, warehouseId: A, quantity: units(1) })
        .missing
    ).toBe(units(1));
    expect(
      t.stock.allocate({
        variantId,
        warehouseId: A,
        quantity: units(1),
        today: "2026-10-01",
      }).missing
    ).toBe(0);
    let error: unknown;
    try {
      t.stock.allocate({
        variantId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
        warehouseId: A,
        quantity: units(1),
      });
    } catch (caught) {
      error = caught;
    }
    expect(isStockError(error) && error.code).toBe("NOT_FOUND");
  });
});

describe("reservations", () => {
  it("holds a quantity for a source, moves it, lets it go, and every figure follows", () => {
    const B = t.warehouse("B");
    const { variantId } = t.product("P");
    t.move({ variantId, warehouseId: A, quantity: units(10) });
    t.stock.reserve({
      source: line,
      variantId,
      warehouseId: A,
      quantity: units(3),
    });
    expect(t.stock.available(variantId, A)).toBe(units(7));
    expect(t.stock.sellable(variantId, A)).toBe(units(7));
    expect(t.stock.reservation(line)).toMatchObject({
      source: line,
      variantId,
      warehouseId: A,
      quantity: units(3),
      releasedAt: null,
      version: 1,
    });
    // The same hold again changes nothing.
    t.stock.reserve({
      source: line,
      variantId,
      warehouseId: A,
      quantity: units(3),
    });
    expect(t.stock.reservation(line)?.version).toBe(1);
    t.stock.reserve({
      source: line2,
      variantId,
      warehouseId: A,
      quantity: units(1),
    });
    expect(t.stock.reservations(variantId).map((row) => row.quantity)).toEqual([
      units(3),
      units(1),
    ]);
    expect(t.stock.reservations(variantId, B)).toEqual([]);
    // Moved to B: A's figure drops, a row of B holds it though nothing moved there.
    t.stock.reserve({
      source: line,
      variantId,
      warehouseId: B,
      quantity: units(2),
    });
    expect(t.stock.available(variantId, A)).toBe(units(9));
    expect(t.stock.available(variantId, B)).toBe(units(-2));
    expect(
      t.stock.queries.status({
        groupBy: "warehouse",
        warehouseId: B,
        filter: "all",
      }).rows[0]
    ).toMatchObject({
      quantity: 0,
      reserved: units(2),
    });
    expect(t.stock.verify(false).differences).toBe(0);
    expect(t.stock.release(line)).toBe(true);
    expect(t.stock.release(line)).toBe(false);
    expect(
      t.stock.release({ type: "x", id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" })
    ).toBe(false);
    expect(t.stock.reservation(line)?.releasedAt).not.toBeNull();
    // A row no movement touched and nothing holds is gone with its summary.
    expect(
      t.db
        .prepare(
          "SELECT COUNT(*) AS n FROM stock_balance WHERE warehouse_id = ?"
        )
        .get(B)
    ).toEqual({ n: 0 });
    expect(
      t.db
        .prepare(
          "SELECT COUNT(*) AS n FROM stock_summary WHERE warehouse_id = ?"
        )
        .get(B)
    ).toEqual({ n: 0 });
    // Held again after the release.
    t.stock.reserve({
      source: line,
      variantId,
      warehouseId: A,
      quantity: units(1),
    });
    expect(t.stock.available(variantId, A)).toBe(units(8));
    t.stock.reserve({
      source: line,
      variantId,
      warehouseId: A,
      quantity: units(0),
    });
    expect(t.stock.available(variantId, A)).toBe(units(9));
    expect(
      t.events.filter((event) => event.type === "stock.reservation.changed")
    ).toHaveLength(6);
    expect(t.stock.verify(false).differences).toBe(0);
    expect(() =>
      t.stock.reserve({
        source: line,
        variantId,
        warehouseId: A,
        quantity: units(-1),
      })
    ).toThrow(TypeError);
  });
});
