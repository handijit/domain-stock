import { afterEach, describe, expect, test } from "vitest";

import {
  COSTED_INBOUND_KINDS,
  fillText,
  isStockError,
  MOVEMENT_KIND_RULES,
} from "../lib/index";
import type { StockError } from "../lib/index";
import { ledgerInvariants } from "../lib/testing";
import { lira, openStock, units } from "./support/db";
import type { TestStock } from "./support/db";

// One test per fixed bug, named after the wrong behaviour; each goes red with its fix reverted.

let t: TestStock | null = null;
afterEach(() => {
  t?.close();
  t = null;
});

const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

const doc = (n: number) => ({
  type: "sales.document",
  id: `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`,
});

describe("1.0.0", () => {
  test("fillText filled a mark named after an Object member with that member's source", () => {
    expect(fillText("{constructor} {toString} {name}", { name: "Kalem" })).toBe(
      "{constructor} {toString} Kalem"
    );
  });

  test("COSTED_INBOUND_KINDS named a kind the ledger never takes, and the checker costed a program's kind of that name", () => {
    expect([...COSTED_INBOUND_KINDS]).toEqual(
      Object.entries(MOVEMENT_KIND_RULES)
        .filter(([, rule]) => rule.costed)
        .map(([kind]) => kind)
    );
    // A program's uncosted kind that happens to carry the name.
    t = openStock({
      movementKinds: { count_surplus_costed: { costed: false, direction: 1 } },
    });
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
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
    t.stock.post(doc(1), [line("receipt", 1, 1, 10)]);
    t.stock.post(doc(2), [line("count_surplus_costed", 1, 1, 70)]);
    t.stock.post(doc(3), [line("receipt", 1, 2, 40)]);
    t.stock.post(doc(4), [line("issue", -1, 3)]);
    t.stock.reverse(doc(2));
    expect(
      ledgerInvariants(t.db, () => t!.stock.verify(false), { forbid: true })
    ).toEqual([]);
  });

  test("a location could be put under its own descendant, and neither could then be removed", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const a = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "A",
    });
    const b = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "B",
      parentId: a,
    });
    const c = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "C",
      parentId: b,
    });
    expect(
      refusal(() =>
        t!.stock.locations.save({
          id: a,
          warehouseId: main,
          code: "A",
          parentId: c,
        })
      )
    ).toMatchObject({
      code: "INVALID",
      message: "Bir raf kendi alt rafının altına taşınamaz.",
      fields: [
        {
          field: "parentId",
          message: "Bir raf kendi alt rafının altına taşınamaz.",
        },
      ],
    });
    expect(t.stock.locations.get(a)?.parentId).toBeNull();
  });

  test("post wrote stock on a location of another warehouse, a lot of another product, a serial number of another variant", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const shop = t.warehouse("SUBE");
    const shelf = t.location(shop, "S-1");
    const pen = t.product("KLM");
    const milk = t.product("SUT", { tracking: "lot" });
    const cheese = t.product("PEY", { tracking: "lot" });
    const phone = t.product("TEL", { tracking: "serial" });
    const tablet = t.product("TAB", { tracking: "serial" });
    const lot = t.stock.lots.getOrCreate({
      productId: cheese.productId,
      lotNo: "L1",
    });
    const serial = t.stock.serials.register({
      variantId: tablet.variantId,
      serialNo: "SN1",
    });
    const receipt = (variantId: string, key: object) => () =>
      t!.stock.post(null, [
        {
          variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
          ...key,
        },
      ]);
    expect(
      refusal(receipt(pen.variantId, { locationId: shelf }))
    ).toMatchObject({
      code: "INVALID",
      fields: [{ field: "locationId", message: "Raf bu depoda bulunamadı." }],
    });
    expect(refusal(receipt(milk.variantId, { lotId: lot })).fields).toEqual([
      {
        field: "lotId",
        message:
          "Lot bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
      },
    ]);
    expect(
      refusal(receipt(phone.variantId, { serialId: serial })).fields
    ).toEqual([
      {
        field: "serialId",
        message:
          "Seri numarası bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
      },
    ]);
    expect(t.stock.queries.movements({ warehouseId: main }).rows).toEqual([]);
  });

  test("post stored a malformed instant or day, and a fractional cost failed with BigInt's RangeError", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    const post = (extra: object) => () =>
      t!.stock.post(null, [
        {
          variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
          ...extra,
        },
      ]);
    expect(post({ occurredAt: "2026-11-10 12:00" })).toThrow(
      'post: occurredAt is an ISO 8601 UTC instant, got "2026-11-10 12:00"'
    );
    expect(post({ date: "10.11.2026" })).toThrow(
      'post: date is a calendar day (YYYY-MM-DD), got "10.11.2026"'
    );
    expect(post({ unitCost: 1.5 })).toThrow(
      "post: unitCost is a whole scaled number, got 1.5"
    );
    expect(post({ enteredQuantity: 2.5 })).toThrow(
      "post: enteredQuantity is a whole scaled number, got 2.5"
    );
    expect(t.stock.queries.movements({ warehouseId: main }).rows).toEqual([]);
  });

  test("allocate answered a negative quantity as a negative shortfall", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    expect(() =>
      t!.stock.allocate({ variantId, warehouseId: main, quantity: -5 as never })
    ).toThrow("allocate: the quantity is a whole Qty4 from 0, got -5");
    expect(
      t.stock.allocate({ variantId, warehouseId: main, quantity: 0 as never })
    ).toEqual({ parts: [], missing: 0, onHand: 0 });
  });
});

describe("1.0.0, the owner's decisions of 12 December 2026", () => {
  test("a serial-tracked movement without its serial number, or a lot-tracked one without its lot, was written", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const phone = t.product("TEL", { tracking: "serial" });
    const milk = t.product("SUT", { tracking: "lot" });
    const receipt = (variantId: string) => () =>
      t!.stock.post(null, [
        {
          variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
        },
      ]);
    expect(refusal(receipt(phone.variantId))).toMatchObject({
      code: "INVALID",
      message: "Seri izlenen üründe seri numarası zorunludur.",
      fields: [
        {
          field: "serialId",
          message: "Seri izlenen üründe seri numarası zorunludur.",
        },
      ],
    });
    expect(refusal(receipt(milk.variantId))).toMatchObject({
      code: "INVALID",
      fields: [
        {
          field: "lotId",
          message: "Lot izlenen üründe lot numarası zorunludur.",
        },
      ],
    });
    expect(
      t.stock.onHand(phone.variantId) + t.stock.onHand(milk.variantId)
    ).toBe(0);
  });

  test("a write below zero was refused with a code of its own instead of the contract's BLOCKED", () => {
    t = openStock();
    const main = t.warehouse("MRK");
    const pen = t.product("KLM");
    const milk = t.product("SUT", { tracking: "lot" });
    const lotId = t.stock.lots.getOrCreate({
      productId: milk.productId,
      lotNo: "L1",
    });
    const issue =
      (variantId: string, extra: object = {}) =>
      () =>
        t!.stock.post(doc(9), [
          {
            variantId,
            warehouseId: main,
            direction: -1,
            quantity: units(1),
            kind: "issue",
            ...extra,
          },
        ]);
    t.setPolicy("warn");
    const warned = refusal(issue(pen.variantId));
    expect(warned.code).toBe("BLOCKED");
    expect(warned.details).toMatchObject({
      reason: "negative_stock",
      confirmable: true,
    });
    // K-6: an ordinary item goes below zero once the user confirms; a lot never does.
    t.stock.post(
      doc(9),
      [
        {
          variantId: pen.variantId,
          warehouseId: main,
          direction: -1,
          quantity: units(1),
          kind: "issue",
        },
      ],
      { allowNegative: true }
    );
    expect(t.stock.onHand(pen.variantId)).toBe(-units(1));
    t.setPolicy("allow");
    const tracked = refusal(issue(milk.variantId, { lotId }));
    expect(tracked.code).toBe("BLOCKED");
    expect(tracked.details).toMatchObject({
      reason: "negative_stock",
      confirmable: false,
    });
  });
});
