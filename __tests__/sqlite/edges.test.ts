import { productInput } from "@handijitcom/domain-product/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import { createStockService, virtualWarehouseId } from "../../lib/sqlite";
import { openStock, unit, units } from "../support/db";
import type { TestStock } from "../support/db";

// The edges of the ledger's face that the scenario tests do not reach on their way.

let t: TestStock;
beforeEach(() => {
  t = openStock();
});
afterEach(() => t.close());

const thrown = (work: () => unknown): Error => {
  try {
    work();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
};

describe("the service's defaults", () => {
  it("forbids negative stock when the program names no policy, and reads the company's zone", () => {
    const plain = createStockService(t.data);
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    const refused = thrown(() =>
      plain.post(null, [
        {
          variantId,
          warehouseId: main,
          direction: -1,
          quantity: units(1),
          kind: "issue",
        },
      ])
    );
    expect(isStockError(refused) && refused.code).toBe("BLOCKED");
  });

  it("refuses a code that is not text as an empty one", () => {
    const refused = thrown(() =>
      t.stock.warehouses.save({ id: null, code: undefined as never, name: "X" })
    );
    expect(refused.message).toBe("Depo kodunu yazın.");
  });
});

describe("the ledger's edges", () => {
  it("names the first three shortages and counts the rest", () => {
    const main = t.warehouse("MRK");
    const items = ["A", "B", "C", "D", "E"].map(
      (code) => t.product(code).variantId
    );
    const refused = thrown(() =>
      t.stock.post(
        null,
        items.map((variantId) => ({
          variantId,
          warehouseId: main,
          direction: -1 as const,
          quantity: units(1),
          kind: "issue" as const,
        }))
      )
    );
    expect(refused.message).toBe(
      "Depoda yeterli stok yok: Ürün A (MRK: 1 eksik); Ürün B (MRK: 1 eksik); Ürün C (MRK: 1 eksik) ve 2 kalem daha."
    );
  });

  it("takes a serial number written straight into the scrap warehouse", () => {
    const { variantId } = t.product("S", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "S1" });
    t.move({ variantId, warehouseId: virtualWarehouseId("scrap"), serialId });
    expect(t.stock.serials.get(serialId)).toMatchObject({ status: "scrapped" });
  });

  it("answers no reservation for a source that holds nothing", () => {
    expect(
      t.stock.reservation({
        type: "x",
        id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
      })
    ).toBeNull();
  });

  it("moves part of a location's lots, the soonest first", () => {
    const main = t.warehouse("MRK");
    const from = t.location(main, "A-01");
    const to = t.location(main, "B-01");
    const { productId, variantId } = t.product("L", { tracking: "lot" });
    for (const [lotNo, expiresOn] of [
      ["L1", "2027-01-01"],
      ["L2", "2027-02-01"],
    ] as const)
      t.move({
        variantId,
        warehouseId: main,
        locationId: from,
        lotId: t.stock.lots.getOrCreate({ productId, lotNo, expiresOn }),
      });
    expect(
      t.stock.locations.move({
        variantId,
        warehouseId: main,
        fromLocationId: from,
        toLocationId: to,
        quantity: units(1),
      }).parts
    ).toEqual([{ lotNo: "L1", quantity: units(1) }]);
  });
});

describe("the card's events, every way", () => {
  it("reads a left-out tracking as none and a left-out serial format as the card's", () => {
    const main = t.warehouse("MRK");
    const plain = t.product("P");
    t.move({ variantId: plain.variantId, warehouseId: main });
    const card = t.card.products.get(plain.productId)!;
    t.card.products.save({ ...card, tracking: undefined });
    const phone = t.product("TEL", {
      tracking: "serial",
      serialFormat: "imei",
    });
    const serialId = t.stock.serials.register({
      variantId: phone.variantId,
      serialNo: "490154203237518",
    });
    t.move({ variantId: phone.variantId, warehouseId: main, serialId });
    t.card.products.save({
      ...t.card.products.get(phone.productId)!,
      serialFormat: undefined,
      name: "Telefon",
    });
    expect(t.card.products.get(phone.productId)?.name).toBe("Telefon");
  });

  it("lets a variant or a unit that never moved go from a card that did", () => {
    const main = t.warehouse("MRK");
    const axis = t.card.axes.list().find((row) => row.name === "Renk")!;
    const { productId } = t.product("V", {
      units: [{ unitId: unit("koli"), factor: units(12) }],
      axisIds: [axis.id],
      variants: axis.values.slice(0, 2).map((value) => ({
        id: null,
        key: value.id,
        sku: `V-${value.shortCode}`,
        axisValues: { [axis.id]: value.id },
      })),
    });
    const card = t.card.products.get(productId)!;
    t.move({ variantId: card.variants[0]!.id, warehouseId: main });
    t.card.products.save({
      ...productInput("V"),
      ...card,
      variants: [card.variants[0]!],
      units: [],
    });
    const after = t.card.products.get(productId)!;
    expect(after.variants).toHaveLength(1);
    expect(after.units).toHaveLength(0);
  });
});
