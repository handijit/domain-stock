import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import type { StockError } from "../../lib";
import { virtualWarehouseId } from "../../lib/sqlite";
import { DAY, lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// Lots and serial numbers: 1.x findOrCreateLot, quarantineExpired, the lot rules of an issue
// (tests/unit/engine/lot-rules.test.ts, shelf-life-expiry.test.ts) and scenario 4's serial
// numbers (serial-unique.test.ts) at the ledger's level.

let t: TestStock;
beforeEach(() => {
  t = openStock();
});
afterEach(() => t.close());

const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

const IMEI = "490154203237518";
const doc = {
  type: "sales.document",
  id: "0193a3c4-7e21-7a3b-9c4d-00000000d0c1",
};

describe("lots", () => {
  it("finds a lot by its number in any case, or makes a released one", () => {
    const { productId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const id = t.stock.lots.getOrCreate({
      productId,
      lotNo: " L1 ",
      unitCost: lira(3),
      supplierLotNo: "S-9",
      producedOn: "2026-10-01",
    });
    expect(t.stock.lots.get(id)).toMatchObject({
      productId,
      lotNo: "L1",
      supplierLotNo: "S-9",
      producedOn: "2026-10-01",
      expiresOn: null,
      status: "released",
      statusChangedAt: null,
      unitCost: lira(3),
    });
    // A lot without an expiry date takes the one given later; one with a date keeps it.
    expect(
      t.stock.lots.getOrCreate({
        productId,
        lotNo: "l1",
        expiresOn: "2026-12-01",
      })
    ).toBe(id);
    expect(t.stock.lots.get(id)?.expiresOn).toBe("2026-12-01");
    t.stock.lots.getOrCreate({
      productId,
      lotNo: "L1",
      expiresOn: "2027-01-01",
    });
    t.stock.lots.getOrCreate({ productId, lotNo: "L1" });
    expect(t.stock.lots.get(id)?.expiresOn).toBe("2026-12-01");
    expect(t.stock.lots.find(productId, "L1")?.id).toBe(id);
    expect(t.stock.lots.find(productId, "L2")).toBeNull();
    expect(t.stock.lots.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff")).toBeNull();
    const undated = t.stock.lots.getOrCreate({ productId, lotNo: "L0" });
    const early = t.stock.lots.getOrCreate({
      productId,
      lotNo: "L3",
      expiresOn: "2026-11-30",
    });
    expect(t.stock.lots.list(productId).map((lot) => lot.id)).toEqual([
      early,
      id,
      undated,
    ]);
  });

  it("changes lots' state and tells the program", () => {
    const { productId } = t.product("SUT", { tracking: "lot" });
    const a = t.stock.lots.getOrCreate({ productId, lotNo: "A" });
    const b = t.stock.lots.getOrCreate({ productId, lotNo: "B" });
    expect(t.stock.lots.setStatus([a, b], "blocked")).toBe(2);
    expect(t.stock.lots.setStatus([a], "blocked")).toBe(0);
    expect(t.stock.lots.get(a)).toMatchObject({ status: "blocked" });
    expect(t.stock.lots.get(a)?.statusChangedAt).not.toBeNull();
    expect(t.events).toEqual([
      { type: "stock.lot.status_changed", lotIds: [a, b], status: "blocked" },
    ]);
    expect(() => t.stock.lots.setStatus([a], "gone" as never)).toThrow(
      TypeError
    );
    expect(
      refusal(() =>
        t.stock.lots.setStatus(
          ["0193a3c4-7e21-7a3b-9c4d-0000000000ff"],
          "released"
        )
      ).code
    ).toBe("NOT_FOUND");
  });

  it("[S3] quarantines the use-by lots whose date has passed, once", () => {
    const { productId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const best = t.product("BIS", {
      tracking: "lot",
      expiryKind: "best_before",
    });
    const old = t.stock.lots.getOrCreate({
      productId,
      lotNo: "OLD",
      expiresOn: "2026-11-09",
    });
    const today = t.stock.lots.getOrCreate({
      productId,
      lotNo: "TODAY",
      expiresOn: "2026-11-10",
    });
    const biscuit = t.stock.lots.getOrCreate({
      productId: best.productId,
      lotNo: "B",
      expiresOn: "2026-01-01",
    });
    expect(t.stock.lots.quarantineExpired()).toBe(1);
    expect(t.stock.lots.get(old)?.status).toBe("quarantine");
    expect(t.stock.lots.get(today)?.status).toBe("released");
    expect(t.stock.lots.get(biscuit)?.status).toBe("released");
    expect(t.stock.lots.quarantineExpired()).toBe(0);
    t.advance(DAY);
    expect(t.stock.lots.quarantineExpired()).toBe(1);
    expect(t.stock.lots.quarantineExpired("2030-01-01")).toBe(0);
  });

  it("says why a lot cannot leave on a sale", () => {
    const { productId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const lot = (lotNo: string, expiresOn: string | null) =>
      t.stock.lots.getOrCreate({ productId, lotNo, expiresOn });
    const ok = lot("OK", "2027-01-01");
    const undated = lot("ND", null);
    const expired = lot("EXP", "2026-11-01");
    const blocked = lot("BLK", "2027-01-01");
    t.stock.lots.setStatus([blocked], "blocked");
    const use = { expiryKind: "use_by" as const };
    expect(t.stock.lots.issuable(ok, use)).toBeNull();
    expect(t.stock.lots.issuable(undated, use)).toBeNull();
    expect(t.stock.lots.issuable(blocked, use)).toEqual({
      reason: "status",
      status: "blocked",
    });
    expect(t.stock.lots.issuable(expired, use)).toEqual({
      reason: "expired",
      expiresOn: "2026-11-01",
    });
    expect(
      t.stock.lots.issuable(expired, { expiryKind: "best_before" })
    ).toBeNull();
    expect(
      t.stock.lots.issuable(expired, {
        expiryKind: "none",
        minExpiresOn: "2030-01-01",
      })
    ).toBeNull();
    // The customer wants 90 days: a lot that ends in 52 is refused.
    const min = t.stock.lots.minExpiresOn(90, "2026-11-10");
    expect(min).toBe("2027-02-08");
    expect(t.stock.lots.minExpiresOn(null)).toBeNull();
    expect(
      t.stock.lots.issuable(ok, {
        ...use,
        today: "2026-11-10",
        minExpiresOn: min,
      })
    ).toEqual({
      reason: "shelf_life",
      expiresOn: "2027-01-01",
      daysLeft: 52,
    });
    expect(
      refusal(() =>
        t.stock.lots.issuable("0193a3c4-7e21-7a3b-9c4d-0000000000ff", use)
      ).code
    ).toBe("NOT_FOUND");
    expect(
      (
        [
          "pending",
          "blocked",
          "quarantine",
          "recalled",
          "destroyed",
          "released",
          "promotion",
        ] as const
      ).map((status) => t.stock.lots.statusWord(status))
    ).toEqual([
      "onay bekliyor",
      "bloke",
      "karantinada",
      "geri çağrıldı",
      "imha edildi",
      "",
      "",
    ]);
  });

  it("finds the lot a sale without a lot would take first, and whether a lot leaves later", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("SUT", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const add = (lotNo: string, expiresOn: string | null) => {
      const lotId = t.stock.lots.getOrCreate({ productId, lotNo, expiresOn });
      t.move({ variantId, warehouseId: main, lotId });
      return lotId;
    };
    const expired = add("EXP", "2026-11-01");
    const soon = add("SOON", "2026-12-01");
    const late = add("LATE", "2027-06-01");
    const undated = add("ND", null);
    const first = (rule: "fefo" | "fifo", minExpiresOn: string | null = null) =>
      t.stock.lots.firstIssuable({
        variantId,
        warehouseId: main,
        rule,
        expiryKind: "use_by",
        minExpiresOn,
      })?.id;
    expect(first("fefo")).toBe(soon);
    expect(first("fifo")).toBe(soon);
    expect(first("fefo", "2027-01-01")).toBe(late);
    expect(
      t.stock.lots.firstIssuable({
        variantId,
        warehouseId: main,
        rule: "fifo",
        expiryKind: "none",
      })?.id
    ).toBe(expired);
    expect(first("fefo", "2030-01-01")).toBe(undated);
    t.stock.lots.setStatus([undated], "blocked");
    expect(first("fefo", "2030-01-01")).toBeUndefined();
    const lots = Object.fromEntries(
      [expired, soon, late, undated].map((id) => [id, t.stock.lots.get(id)!])
    );
    const later = (rule: "fefo" | "fifo", a: string, b: string) =>
      t.stock.lots.leavesLater(rule, lots[a]!, lots[b]!);
    expect(later("fefo", late, soon)).toBe(true);
    expect(later("fefo", soon, late)).toBe(false);
    expect(later("fefo", soon, soon)).toBe(false);
    expect(later("fefo", undated, soon)).toBe(true);
    expect(later("fefo", soon, undated)).toBe(false);
    expect(later("fifo", soon, expired)).toBe(true);
    expect(later("fifo", expired, soon)).toBe(false);
  });
});

describe("serial numbers", () => {
  it("registers a serial number once per variant and follows it through the ledger", () => {
    const main = t.warehouse("MRK");
    const shelf = t.location(main, "A-01");
    const { productId, variantId } = t.product("LPT", { tracking: "serial" });
    const lotId = t.stock.lots.getOrCreate({ productId, lotNo: "L" });
    const id = t.stock.serials.register({
      variantId,
      serialNo: " SN-1 ",
      unitCost: lira(1000),
      lotId,
      secondNo: "MAC",
      warrantyUntil: "2028-01-01",
    });
    expect(t.stock.serials.register({ variantId, serialNo: "sn-1" })).toBe(id);
    expect(t.stock.serials.get(id)).toMatchObject({
      serialNo: "SN-1",
      secondNo: "MAC",
      lotId,
      warrantyUntil: "2028-01-01",
      unitCost: lira(1000),
      status: null,
      warehouseId: null,
      locationId: null,
    });
    t.move({ variantId, warehouseId: main, locationId: shelf, serialId: id });
    expect(t.stock.serials.find(variantId, "SN-1")).toMatchObject({
      status: "in_stock",
      warehouseId: main,
      locationId: shelf,
    });
    expect(t.stock.serials.locationOf(id, main)).toBe(shelf);
    expect(
      t.stock.serials.locationOf(id, virtualWarehouseId("transit"), null)
    ).toBeNull();
    expect(
      t.stock.serials.available(variantId, main).map((serial) => serial.id)
    ).toEqual([id]);
    t.stock.post(doc, [
      {
        variantId,
        warehouseId: main,
        locationId: shelf,
        serialId: id,
        direction: -1,
        quantity: units(1),
        kind: "custody_out",
      },
      {
        variantId,
        warehouseId: virtualWarehouseId("custody"),
        serialId: id,
        direction: 1,
        quantity: units(1),
        kind: "custody_out",
      },
    ]);
    expect(t.stock.serials.get(id)).toMatchObject({
      status: "in_custody",
      warehouseId: virtualWarehouseId("custody"),
      locationId: null,
    });
    expect(t.stock.serials.history(id).map((row) => row.kind)).toEqual([
      "receipt",
      "custody_out",
      "custody_out",
    ]);
    expect(t.stock.serials.list(variantId).map((serial) => serial.id)).toEqual([
      id,
    ]);
    expect(t.stock.serials.find(variantId, "YOK")).toBeNull();
    expect(
      t.stock.serials.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff")
    ).toBeNull();
    expect(
      refusal(() => t.stock.serials.register({ variantId, serialNo: " " }))
        .message
    ).toBe("Seri numarasını yazın.");
  });

  it("says a serial number gone out is sold, returned, scrapped or lost", () => {
    const main = t.warehouse("MRK");
    const scrap = virtualWarehouseId("scrap");
    const { variantId } = t.product("LPT", { tracking: "serial" });
    const serial = (no: string) => {
      const id = t.stock.serials.register({ variantId, serialNo: no });
      t.move({ variantId, warehouseId: main, serialId: id });
      return id;
    };
    const out = (
      serialId: string,
      kind: "issue" | "purchase_return" | "consumption"
    ) =>
      t.stock.post(null, [
        {
          variantId,
          warehouseId: main,
          serialId,
          direction: -1,
          quantity: units(1),
          kind,
        },
      ]);
    const sold = serial("S1");
    out(sold, "issue");
    const returned = serial("S2");
    out(returned, "purchase_return");
    const consumed = serial("S3");
    out(consumed, "consumption");
    const scrapped = serial("S4");
    t.stock.post(null, [
      {
        variantId,
        warehouseId: main,
        serialId: scrapped,
        direction: -1,
        quantity: units(1),
        kind: "scrap",
      },
      {
        variantId,
        warehouseId: scrap,
        serialId: scrapped,
        direction: 1,
        quantity: units(1),
        kind: "scrap",
      },
    ]);
    expect(
      [sold, returned, consumed, scrapped].map(
        (id) => t.stock.serials.get(id)?.status
      )
    ).toEqual(["sold", "returned", "lost", "scrapped"]);
    expect(t.stock.serials.get(scrapped)?.warehouseId).toBe(scrap);
  });

  it("keeps a state recorded beside the ledger until the serial moves again", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("LPT", { tracking: "serial" });
    const id = t.stock.serials.register({ variantId, serialNo: "S1" });
    t.move({ variantId, warehouseId: main, serialId: id });
    t.stock.post(null, [
      {
        variantId,
        warehouseId: main,
        serialId: id,
        direction: -1,
        quantity: units(1),
        kind: "consumption",
      },
    ]);
    expect(t.stock.serials.get(id)?.status).toBe("lost");
    // 1.x wrote "scrapped" for a serial consumed in custody: the engine records it.
    t.stock.serials.recordState({
      serialId: id,
      status: "scrapped",
      note: "tüketildi",
    });
    expect(t.stock.serials.get(id)).toMatchObject({
      status: "scrapped",
      warehouseId: null,
    });
    expect(t.events.at(-1)).toEqual({
      type: "stock.serial.state_recorded",
      serialId: id,
    });
    expect(t.stock.verify(false).differences).toBe(0);
    // Found again: its movements speak once more.
    t.move({ variantId, warehouseId: main, serialId: id });
    expect(t.stock.serials.get(id)?.status).toBe("in_stock");
    expect(() =>
      t.stock.serials.recordState({ serialId: id, status: "gone" as never })
    ).toThrow(TypeError);
    expect(
      refusal(() =>
        t.stock.serials.recordState({
          serialId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
          status: "lost",
        })
      ).code
    ).toBe("NOT_FOUND");
    // A state recorded for a serial that never moved is its state.
    const fresh = t.stock.serials.register({ variantId, serialNo: "S2" });
    t.stock.serials.recordState({
      serialId: fresh,
      status: "in_service",
      warehouseId: main,
    });
    expect(t.stock.serials.get(fresh)).toMatchObject({
      status: "in_service",
      warehouseId: main,
    });
  });

  it("[S4] refuses a serial number in stock in another variant of the product, an IMEI in any IMEI product", () => {
    const main = t.warehouse("MRK");
    const color = t.card.axes.list().find((axis) => axis.name === "Renk")!;
    const { productId } = t.product("MKN", {
      tracking: "serial",
      axisIds: [color.id],
      variants: color.values.slice(0, 2).map((value) => ({
        id: null,
        key: value.id,
        sku: `MKN-${value.shortCode}`,
        axisValues: { [color.id]: value.id },
      })),
    });
    const [first, second] = t.card.products
      .get(productId)!
      .variants.map((variant) => variant.id);
    const receive = (variantId: string, serialNo: string) =>
      t.move({
        variantId,
        warehouseId: main,
        serialId: t.stock.serials.register({ variantId, serialNo }),
      });
    expect(t.stock.serials.inboundProblem(first!, "SN-001")).toBeNull();
    receive(first!, "SN-001");
    expect(t.stock.serials.inboundProblem(second!, "sn-001")).toEqual({
      code: "elsewhere",
      message: `sn-001 seri numarası zaten stokta: Ürün MKN Siyah.`,
    });
    // Another product's serial numbers are its own (a free format).
    const other = t.product("BSK", { tracking: "serial" });
    expect(
      t.stock.serials.inboundProblem(other.variantId, "SN-001")
    ).toBeNull();
    const phone = t.product("TEL", {
      tracking: "serial",
      serialFormat: "imei",
    });
    const phone2 = t.product("TEL2", {
      tracking: "serial",
      serialFormat: "imei",
    });
    expect(t.stock.serials.inboundProblem(phone.variantId, "12345")).toEqual({
      code: "imei",
      message:
        "12345 geçerli bir IMEI değil: 5 hane, IMEI 15 hanedir. Kutudaki ya da cihazdaki (*#06#) IMEI’yi okutun.",
    });
    receive(phone.variantId, IMEI);
    expect(
      t.stock.serials.inboundProblem(phone2.variantId, IMEI)
    ).toMatchObject({ code: "elsewhere" });
    const [serial] = t.stock.serials.list(phone.variantId);
    t.stock.post(null, [
      {
        variantId: phone.variantId,
        warehouseId: main,
        serialId: serial!.id,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    // Sold: the device may come back in, under the other card (a trade-in).
    expect(t.stock.serials.inboundProblem(phone2.variantId, IMEI)).toBeNull();
    expect(
      refusal(() => t.stock.serials.inboundProblem(phone.variantId, " ")).code
    ).toBe("INVALID");
    expect(
      refusal(() =>
        t.stock.serials.inboundProblem(
          "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
          "x"
        )
      ).code
    ).toBe("NOT_FOUND");
  });
});
