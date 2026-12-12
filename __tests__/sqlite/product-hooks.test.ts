import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isProductError } from "@handijitcom/domain-product";
import { productInput } from "@handijitcom/domain-product/testing";

import { openStock, unit, units } from "../support/db";
import type { TestStock } from "../support/db";

// The ledger's answer to the card's events: a card change the ledger cannot carry is refused in
// the same transaction (1.x product.service's stock guards; product-remove-counted.test.ts,
// factor-change.test.ts at this level).

let t: TestStock;
beforeEach(() => {
  t = openStock();
});
afterEach(() => t.close());

const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (isProductError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

describe("the card's events", () => {
  it("keeps the base unit and the tracking of a product that moved", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("X");
    const card = () => t.card.products.get(productId)!;
    // Before any movement both may change.
    t.card.products.save({
      ...card(),
      baseUnitId: unit("kg"),
      tracking: "lot",
    });
    t.card.products.save({
      ...card(),
      baseUnitId: unit("adet"),
      tracking: "none",
    });
    t.move({ variantId, warehouseId: main });
    expect(
      refusal(() => t.card.products.save({ ...card(), baseUnitId: unit("kg") }))
        .fields
    ).toEqual([
      {
        field: "baseUnitId",
        message:
          "Hareketi olan ürünün ana birimi değiştirilemez; yeni ürün açın.",
      },
    ]);
    expect(
      refusal(() => t.card.products.save({ ...card(), tracking: "lot" })).fields
    ).toEqual([
      {
        field: "tracking",
        message: "Hareketi olan ürünün izleme türü değiştirilemez.",
      },
    ]);
    // Everything else may change.
    t.card.products.save({ ...card(), name: "Yeni ad" });
    expect(card().name).toBe("Yeni ad");
  });

  it("refuses an IMEI format while a serial number in stock is no IMEI", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("TEL", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "ABC-1" });
    t.move({ variantId, warehouseId: main, serialId });
    const card = () => t.card.products.get(productId)!;
    expect(
      refusal(() => t.card.products.save({ ...card(), serialFormat: "imei" }))
        .fields
    ).toEqual([
      {
        field: "serialFormat",
        message:
          "Stokta IMEI olmayan seri numarası var (ABC-1). Önce o seriyi çıkarın ya da IMEI denetimini açmayın.",
      },
    ]);
    t.stock.post(null, [
      {
        variantId,
        warehouseId: main,
        serialId,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    t.card.products.save({ ...card(), serialFormat: "imei" });
    expect(card().serialFormat).toBe("imei");
    // A plain card keeps "free".
    const plain = t.product("P");
    t.card.products.save({
      ...t.card.products.get(plain.productId)!,
      name: "P2",
    });
  });

  it("refuses to remove a product, a variant or a unit with movements", () => {
    const main = t.warehouse("MRK");
    const moved = t.product("M", {
      units: [{ unitId: unit("koli"), factor: units(12) }],
    });
    const free = t.product("F");
    const carton = t.card.products.get(moved.productId)!.units[0]!.id;
    t.move({
      variantId: moved.variantId,
      warehouseId: main,
      productUnitId: carton,
    });
    const removal = t.card.products.remove([moved.productId, free.productId]);
    expect(JSON.stringify(removal)).toContain("Hareketi var; pasif yapın.");
    expect(t.card.products.get(free.productId)).toBeNull();
    const card = t.card.products.get(moved.productId)!;
    expect(
      refusal(() => t.card.products.save({ ...card, units: [] })).fields
    ).toEqual([
      {
        field: "units",
        message: "Hareketlerde kullanılan bir birim kaldırılamaz.",
      },
    ]);
    const axis = t.card.axes.list().find((row) => row.name === "Renk")!;
    const { productId } = t.product("V", {
      axisIds: [axis.id],
      variants: axis.values.slice(0, 2).map((value) => ({
        id: null,
        key: value.id,
        sku: `V-${value.shortCode}`,
        axisValues: { [axis.id]: value.id },
      })),
    });
    const variants = t.card.products.get(productId)!.variants;
    t.move({ variantId: variants[0]!.id, warehouseId: main });
    const shrink = {
      ...productInput("V"),
      ...t.card.products.get(productId)!,
      variants: [variants[1]!],
    };
    expect(refusal(() => t.card.products.save(shrink)).fields[0]).toMatchObject(
      {
        field: "variants",
        message: `${variants[0]!.sku} seçeneğinin hareketi var; silmek yerine pasif yapın.`,
      }
    );
    // An event the ledger has no answer to passes.
    t.card.units.save({
      id: null,
      name: "Deste",
      symbol: "dst",
      kind: "count",
      decimals: 0,
    });
  });
});
