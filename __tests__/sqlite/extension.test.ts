import { afterEach, describe, expect, it } from "vitest";

import { isProductError } from "@handijitcom/domain-product";

import {
  COSTED_INBOUND_KINDS,
  MOVEMENT_KIND_RULES,
  MOVEMENT_KINDS,
  SERIAL_FORMAT_RULES,
  STOCK_TEXTS,
} from "../../lib";
import type { SerialFormatRule } from "../../lib";
import { createStockService, STOCK_SCHEMA_SQL } from "../../lib/sqlite";
import { ledgerInvariants } from "../../lib/testing";
import { lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// The closed lists motor §4.13 leaves to a program or a sector package, taken without a
// migration of the ledger: movement kinds beyond the sixteen of 1.x and serial number formats
// beyond the IMEI. Also a serial number found in stock by its number, and the cards that keep no
// stock.

let t: TestStock | null = null;
afterEach(() => {
  t?.close();
  t = null;
});

const doc = (id: string) => ({
  type: "sales.document",
  id: `0193a3c4-7e21-7a3b-9c4d-0000000${id}`,
});

/** The card's refusal of a save the ledger answered (`ProductError`, with the ledger's fields). */
const refusal = (work: () => unknown): { message: string; fields: unknown } => {
  try {
    work();
  } catch (error) {
    if (isProductError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

describe("movement kinds", () => {
  it("ships the sixteen kinds of 1.x, costing only the opening and the receipt, with no CHECK", () => {
    expect(Object.keys(MOVEMENT_KIND_RULES)).toEqual([...MOVEMENT_KINDS]);
    expect(
      Object.entries(MOVEMENT_KIND_RULES)
        .filter(([, rule]) => rule.costed)
        .map(([kind]) => kind)
    ).toEqual(["opening", "receipt"]);
    for (const kind of MOVEMENT_KINDS)
      expect(MOVEMENT_KIND_RULES[kind].costed).toBe(
        COSTED_INBOUND_KINDS.has(kind)
      );
    expect(STOCK_SCHEMA_SQL).toContain("  kind TEXT NOT NULL,\n");
    expect(STOCK_SCHEMA_SQL).not.toMatch(/kind IN \('opening'/);
  });

  it("posts a kind a program adds, in its direction, costed or not, and reverses it", () => {
    t = openStock({
      movementKinds: {
        production_in: { direction: 1, costed: true },
        recipe_use: { direction: -1, costed: false },
        set_assembly: { costed: false },
      },
    });
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    expect(t.stock.movementKind("production_in")).toEqual({
      direction: 1,
      costed: true,
    });
    expect(t.stock.movementKind("receipt")).toEqual({ costed: true });
    expect(t.stock.movementKind("gift")).toBeNull();
    const line = (
      kind: string,
      direction: 1 | -1,
      quantity: number,
      cost?: number
    ) => ({
      variantId,
      warehouseId: main,
      direction,
      quantity: units(quantity),
      kind,
      ...(cost === undefined ? {} : { unitCost: lira(cost) }),
    });
    t.stock.post(doc("0a1"), [line("production_in", 1, 10, 10)]);
    // A costed kind of the program's moves the average: (10 × 10 + 10 × 30) / 20 = 20 TL.
    t.stock.post(doc("0a2"), [line("production_in", 1, 10, 30)]);
    expect(t.stock.averageCost(variantId)).toBe(lira(20));
    const [used] = t.stock.post(doc("0a3"), [line("recipe_use", -1, 4)]);
    expect(t.stock.movement(used!)).toMatchObject({
      kind: "recipe_use",
      unitCost: lira(20),
    });
    // A kind without a direction takes either.
    t.stock.post(doc("0a4"), [
      line("set_assembly", -1, 1),
      line("set_assembly", 1, 1),
    ]);
    expect(t.onHand(variantId, main)).toBe(units(16));
    expect(() => t!.stock.post(doc("0a5"), [line("recipe_use", 1, 1)])).toThrow(
      "post: a recipe_use movement goes -1, got 1"
    );
    expect(() => t!.stock.post(doc("0a5"), [line("gift", 1, 1)])).toThrow(
      "post: unknown movement kind gift"
    );
    // A reversal goes the other way and takes the costed inflow's cost back out:
    // (16 × 20 TL − 10 × 30 TL) / 6 = 3,3333 TL (1.x's rule for any costed kind).
    t.stock.reverse(doc("0a2"));
    expect(t.stock.averageCost(variantId)).toBe(33_333);
    t.stock.reverse(doc("0a3"));
    expect(t.onHand(variantId, main)).toBe(units(10));
    expect(
      ledgerInvariants(t.db, () => t!.stock.verify(false), {
        forbid: true,
        costedKinds: ["production_in"],
      })
    ).toEqual([]);
  });

  it("reverses a movement of a kind the program no longer adds", () => {
    t = openStock({
      movementKinds: { recipe_use: { direction: -1, costed: false } },
    });
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    t.move({ variantId, warehouseId: main, quantity: units(5) });
    t.stock.post(doc("0b1"), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(2),
        kind: "recipe_use",
      },
    ]);
    const without = createStockService(t.data);
    expect(without.movementKind("recipe_use")).toBeNull();
    without.reverse(doc("0b1"));
    expect(t.onHand(variantId, main)).toBe(units(5));
  });

  it("refuses an addition that is no name, redefines a shipped kind or has no valid rule", () => {
    const open = (movementKinds: unknown) => () =>
      openStock({ movementKinds: movementKinds as never });
    expect(open({ Üretim: { costed: false } })).toThrow(/lower-case/);
    expect(open({ receipt: { costed: true } })).toThrow(/shipped/);
    expect(open({ out_costed: { costed: true, direction: -1 } })).toThrow(
      /invalid rule/
    );
    expect(open({ sideways: { costed: false, direction: 2 } })).toThrow(
      /invalid rule/
    );
    expect(open({ maybe: { costed: "yes" } })).toThrow(/invalid rule/);
    expect(open({ none: null })).toThrow(/invalid rule/);
    expect(open([])).toThrow(/object of rules/);
  });
});

describe("serial number formats", () => {
  /** A vehicle identification number: 17 letters and digits, never I, O or Q (ISO 3779). */
  const vin: SerialFormatRule = {
    check: (value) =>
      /^[A-HJ-NPR-Z0-9]{17}$/.test(value.trim())
        ? null
        : "Şasi numarası 17 harf ve rakamdır.",
    uniqueAcrossProducts: true,
  };

  it("ships the IMEI's rule and checks a program's format on the way in, across products", () => {
    expect(Object.keys(SERIAL_FORMAT_RULES)).toEqual(["imei"]);
    expect(SERIAL_FORMAT_RULES.imei.check("123", STOCK_TEXTS)).not.toBeNull();
    t = openStock(
      { serialFormats: { vin } },
      { card: { serialFormats: ["vin"] } }
    );
    const main = t.warehouse("MRK");
    const car = t.product("CAR", { tracking: "serial", serialFormat: "vin" });
    const van = t.product("VAN", { tracking: "serial", serialFormat: "vin" });
    expect(t.stock.serials.inboundProblem(car.variantId, "KISA")).toEqual({
      code: "format",
      message: "Şasi numarası 17 harf ve rakamdır.",
    });
    const serialId = t.stock.serials.register({
      variantId: car.variantId,
      serialNo: "WVWZZZ1JZXW000001",
    });
    t.move({
      variantId: car.variantId,
      warehouseId: main,
      serialId,
      quantity: units(1),
    });
    // One vehicle worldwide: the number in stock under one product is refused under another.
    expect(
      t.stock.serials.inboundProblem(van.variantId, "WVWZZZ1JZXW000001")
    ).toMatchObject({ code: "elsewhere" });
    // An IMEI still answers with its own code.
    const phone = t.product("TEL", {
      tracking: "serial",
      serialFormat: "imei",
    });
    expect(
      t.stock.serials.inboundProblem(phone.variantId, "123")
    ).toMatchObject({ code: "imei" });
  });

  it("refuses turning a card to a format a serial number in stock does not fit", () => {
    t = openStock(
      {
        serialFormats: {
          vin,
          engine_no: {
            check: (value) => (value.startsWith("M") ? null : "M ile başlar."),
            uniqueAcrossProducts: false,
            inStock: (serial, problem) => `${serial}: ${problem}`,
          },
        },
      },
      { card: { serialFormats: ["vin", "engine_no"] } }
    );
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("CAR", { tracking: "serial" });
    const serialId = t.stock.serials.register({
      variantId,
      serialNo: "KISA-1",
    });
    t.move({ variantId, warehouseId: main, serialId, quantity: units(1) });
    const card = t.card.products.get(productId)!;
    const input = (serialFormat: string) => ({
      ...card,
      serialFormat,
      variants: card.variants.map((variant) => ({
        ...variant,
        key: variant.id,
      })),
      barcodes: [],
    });
    expect(
      refusal(() => t!.card.products.save(input("vin") as never)).fields
    ).toEqual([
      {
        field: "serialFormat",
        message:
          "Stokta bu biçime uymayan seri numarası var (KISA-1): Şasi numarası 17 harf ve rakamdır. Önce o seriyi çıkarın ya da biçimi değiştirmeyin.",
      },
    ]);
    expect(
      refusal(() => t!.card.products.save(input("engine_no") as never)).fields
    ).toEqual([{ field: "serialFormat", message: "KISA-1: M ile başlar." }]);
  });

  it("refuses an addition that is no name, redefines free or the IMEI, or has no valid rule", () => {
    const open = (serialFormats: unknown) => () =>
      openStock({ serialFormats: serialFormats as never });
    expect(open({ VIN: vin })).toThrow(/lower-case/);
    expect(open({ free: vin })).toThrow(/shipped/);
    expect(open({ imei: vin })).toThrow(/shipped/);
    expect(open({ vin: { check: "x", uniqueAcrossProducts: true } })).toThrow(
      /invalid rule/
    );
    expect(open({ vin: { ...vin, uniqueAcrossProducts: 1 } })).toThrow(
      /invalid rule/
    );
    expect(open({ vin: { ...vin, inStock: "x" } })).toThrow(/invalid rule/);
  });
});

describe("a serial number in stock by its number", () => {
  it("finds the unit an issue that names the number takes, in that warehouse only", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const branch = t.warehouse("SUB");
    const { variantId } = t.product("PHONE", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "sn-77" });
    expect(t.stock.serials.findInStock(variantId, main, "SN-77")).toBeNull();
    t.move({ variantId, warehouseId: main, serialId, quantity: units(1) });
    expect(t.stock.serials.findInStock(variantId, main, " SN-77 ")?.id).toBe(
      serialId
    );
    expect(t.stock.serials.findInStock(variantId, branch, "SN-77")).toBeNull();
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
    expect(t.stock.serials.findInStock(variantId, main, "SN-77")).toBeNull();
  });
});

describe("a card that keeps no stock", () => {
  it("moves nothing for a service or goods the program does not count", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const service = t.product("HZM", { kind: "service" });
    const labour = t.product("ISC", { kind: "labor" });
    const bag = t.product("POSET", { trackStock: false });
    expect(() =>
      t!.move({ variantId: service.variantId, warehouseId: main })
    ).toThrow(STOCK_TEXTS.moves.service);
    expect(() =>
      t!.move({ variantId: labour.variantId, warehouseId: main })
    ).toThrow(STOCK_TEXTS.moves.labor);
    expect(() =>
      t!.stock.post(doc("0lab"), [
        {
          variantId: labour.variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
        },
      ])
    ).toThrow(STOCK_TEXTS.moves.labor);
    expect(() =>
      t!.move({ variantId: bag.variantId, warehouseId: main })
    ).toThrow(
      "Ürün POSET kartında stok tutulmuyor; hareket yazılmaz. Stok tutulacaksa kartta stok takibini açın."
    );
    // A card that stopped counting can still undo what it wrote before.
    const kept = t.product("KALEM");
    t.stock.post(doc("0c1"), [
      {
        variantId: kept.variantId,
        warehouseId: main,
        direction: 1,
        quantity: units(3),
        kind: "receipt",
      },
    ]);
    const card = t.card.products.get(kept.productId)!;
    t.card.products.save({
      ...card,
      trackStock: false,
      variants: card.variants.map((variant) => ({
        ...variant,
        key: variant.id,
      })),
      barcodes: [],
    } as never);
    t.stock.reverse(doc("0c1"));
    expect(t.onHand(kept.variantId, main)).toBe(0);
  });
});
