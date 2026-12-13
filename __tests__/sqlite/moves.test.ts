import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import type { LocationMoveInput, StockError, WarehouseId } from "../../lib";
import { virtualWarehouseId } from "../../lib/sqlite";
import { lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// Location to location inside one warehouse: a pair of movements, nothing else changes
// (1.x tests/unit/engine/shelf-move.test.ts).

let t: TestStock;
let depot: WarehouseId;
let a1: string;
let b2: string;

const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

const move = (
  input: Partial<LocationMoveInput> & Pick<LocationMoveInput, "variantId">
) =>
  t.stock.locations.move({
    warehouseId: depot,
    fromLocationId: a1,
    toLocationId: b2,
    quantity: units(1),
    ...input,
  });

const onShelf = (
  variantId: string,
  locationId: string,
  lotId?: string
): number =>
  (
    t.db
      .prepare(
        `SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_balance
         WHERE variant_id = ? AND warehouse_id = ? AND location_key = ?${lotId === undefined ? "" : " AND lot_key = ?"}`
      )
      .get(
        variantId,
        depot,
        locationId,
        ...(lotId === undefined ? [] : [lotId])
      ) as { q: number }
  ).q;

const receive = (
  variantId: string,
  quantity: number,
  line: { locationId?: string | null; lotId?: string; serialId?: string } = {}
) =>
  t.move({
    variantId,
    warehouseId: depot,
    quantity: units(quantity),
    unitCost: lira(10),
    locationId: a1,
    ...line,
  });

beforeEach(() => {
  t = openStock();
  depot = t.warehouse("ANA", "Ana depo");
  a1 = t.location(depot, "A-01");
  b2 = t.location(depot, "B-02");
});
afterEach(() => t.close());

describe("locations.move", () => {
  it("moves the quantity in one pair of movements and leaves the warehouse total and the average cost alone", () => {
    const { variantId } = t.product("KLM");
    receive(variantId, 10);
    const cost = t.stock.averageCost(variantId);
    expect(
      move({ variantId, quantity: units(4), note: "Toplama rafına" })
    ).toEqual({
      moved: units(4),
      parts: [{ lotNo: null, quantity: units(4) }],
    });
    expect(onShelf(variantId, a1)).toBe(units(6));
    expect(onShelf(variantId, b2)).toBe(units(4));
    expect(t.onHand(variantId, depot)).toBe(units(10));
    expect(t.stock.averageCost(variantId)).toBe(cost);
    const pair = t.stock.queries
      .movements({ variantId, kind: "shelf_move" })
      .rows.reverse();
    expect(
      pair.map((row) => [
        row.direction,
        row.locationId,
        row.unitCost,
        row.source,
        row.note,
        row.isManual,
      ])
    ).toEqual([
      [-1, a1, cost, null, "Toplama rafına", true],
      [1, b2, cost, null, "Toplama rafına", true],
    ]);
    expect(t.stock.verify(false).differences).toBe(0);
  });

  it("puts away stock that sits on no location, and takes it back off", () => {
    const { variantId } = t.product("VDA");
    receive(variantId, 5, { locationId: null });
    move({
      variantId,
      fromLocationId: null,
      toLocationId: b2,
      quantity: units(5),
    });
    expect(onShelf(variantId, "")).toBe(0);
    expect(onShelf(variantId, b2)).toBe(units(5));
    move({
      variantId,
      fromLocationId: b2,
      toLocationId: null,
      quantity: units(2),
    });
    expect(onShelf(variantId, "")).toBe(units(2));
  });

  it("never takes a location below zero, whatever the negative stock setting", () => {
    const { variantId } = t.product("ZMB");
    receive(variantId, 2);
    t.setPolicy("allow");
    expect(
      refusal(() => move({ variantId, quantity: units(3) }))
    ).toMatchObject({
      code: "BLOCKED",
      message:
        "Ürün ZMB: A-01 stoğunda yeterli miktar yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun.",
      fields: [{ field: "quantity" }],
    });
    expect(onShelf(variantId, a1)).toBe(units(2));
    expect(t.stock.queries.movements({ kind: "shelf_move" }).rows).toEqual([]);
    receive(variantId, 1, { locationId: null });
    expect(
      refusal(() =>
        move({ variantId, fromLocationId: null, quantity: units(2) })
      ).message
    ).toBe(
      "Ürün ZMB: rafsız stoğunda yeterli miktar yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun."
    );
  });

  it("moves a named lot, or the location's lots soonest expiry first", () => {
    const { variantId, productId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "best_before",
    });
    const late = t.stock.lots.getOrCreate({
      productId,
      lotNo: "L-LATE",
      expiresOn: "2027-06-01",
    });
    const soon = t.stock.lots.getOrCreate({
      productId,
      lotNo: "L-SOON",
      expiresOn: "2027-01-01",
    });
    receive(variantId, 3, { lotId: late });
    receive(variantId, 2, { lotId: soon });
    expect(
      move({ variantId, quantity: units(1), lotNo: "l-late" })
    ).toMatchObject({
      parts: [{ lotNo: "L-LATE", quantity: units(1) }],
    });
    expect(onShelf(variantId, b2, late)).toBe(units(1));
    expect(move({ variantId, quantity: units(3) })).toMatchObject({
      parts: [
        { lotNo: "L-SOON", quantity: units(2) },
        { lotNo: "L-LATE", quantity: units(1) },
      ],
    });
    expect(onShelf(variantId, a1)).toBe(units(1));
    expect(onShelf(variantId, b2, soon)).toBe(units(2));
    expect(
      refusal(() => move({ variantId, quantity: units(5) }))
    ).toMatchObject({
      code: "BLOCKED",
      message:
        "Ürün SUT: rafta yeterli stok yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun.",
    });
    expect(refusal(() => move({ variantId, lotNo: "YOK" }))).toMatchObject({
      code: "INVALID",
      fields: [{ field: "lotNo", message: "YOK lotu bulunamadı." }],
    });
    expect(refusal(() => move({ variantId, lotNo: "L-SOON" })).code).toBe(
      "BLOCKED"
    );
  });

  it("moves a serial number one at a time and keeps its location", () => {
    const { variantId } = t.product("LPT", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "SN-1" });
    receive(variantId, 1, { serialId });
    expect(refusal(() => move({ variantId })).fields[0]?.field).toBe(
      "serialNo"
    );
    expect(
      refusal(() => move({ variantId, serialNo: "SN-1", quantity: units(2) }))
        .fields[0]?.field
    ).toBe("quantity");
    expect(
      refusal(() => move({ variantId, serialNo: "SN-2" })).fields[0]?.message
    ).toBe("SN-2 seri numarası bu rafta değil.");
    move({ variantId, serialNo: "SN-1" });
    expect(t.stock.serials.get(serialId)?.locationId).toBe(b2);
    // It is on B-02 now, not on A-01.
    expect(
      refusal(() => move({ variantId, serialNo: "SN-1" })).fields[0]?.field
    ).toBe("serialNo");
    move({
      variantId,
      serialNo: "sn-1",
      fromLocationId: b2,
      toLocationId: null,
    });
    expect(t.stock.serials.get(serialId)?.locationId).toBeNull();
  });

  it("refuses what is not a location move inside one warehouse", () => {
    const { variantId } = t.product("KLM");
    receive(variantId, 5);
    const other = t.warehouse("MGZ");
    const foreign = t.location(other, "X-01");
    const passive = t.stock.locations.save({
      id: null,
      warehouseId: depot,
      code: "P-01",
      status: "passive",
    });
    const service = t.product("HZM", { kind: "service" });
    const labour = t.product("ISC", { kind: "labor" });
    expect(
      refusal(() => move({ variantId, toLocationId: a1 })).fields[0]?.field
    ).toBe("toLocationId");
    expect(
      refusal(() => move({ variantId, toLocationId: foreign })).fields
    ).toEqual([
      { field: "toLocationId", message: "Raf bu depoda bulunamadı." },
    ]);
    expect(
      refusal(() => move({ variantId, fromLocationId: foreign })).fields[0]
        ?.field
    ).toBe("fromLocationId");
    expect(
      refusal(() => move({ variantId, toLocationId: passive })).fields
    ).toEqual([
      {
        field: "toLocationId",
        message: "P-01 rafı pasif; önce rafı etkinleştirin.",
      },
    ]);
    expect(
      refusal(() => move({ variantId: service.variantId })).fields[0]?.field
    ).toBe("variantId");
    expect(refusal(() => move({ variantId: labour.variantId })).fields).toEqual(
      [{ field: "variantId", message: "İşçilik kartının stoğu olmaz." }]
    );
    expect(
      refusal(() => move({ variantId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" }))
        .code
    ).toBe("NOT_FOUND");
    expect(
      refusal(() =>
        move({ variantId, warehouseId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" })
      ).code
    ).toBe("NOT_FOUND");
    expect(
      refusal(() =>
        move({ variantId, warehouseId: virtualWarehouseId("transit") })
      ).fields[0]?.field
    ).toBe("warehouseId");
    expect(
      refusal(() => move({ variantId, quantity: units(0) })).fields[0]?.field
    ).toBe("quantity");
    expect(t.onHand(variantId, depot)).toBe(units(5));
  });

  it("gives the stock status rows their keys, so a location row can be moved", () => {
    const { variantId } = t.product("KLM");
    receive(variantId, 5);
    expect(
      t.stock.queries.status({
        warehouseId: depot,
        filter: "in_stock",
        groupBy: "location",
      }).rows
    ).toEqual([
      expect.objectContaining({
        variantId,
        warehouseId: depot,
        locationId: a1,
        lotId: null,
      }),
    ]);
  });
});
