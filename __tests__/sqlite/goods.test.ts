import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import type { GoodsLineInput, StockError } from "../../lib";
import { systemUnitId } from "@handijitcom/domain-product/sqlite";
import { ledgerInvariants } from "../../lib/testing";
import { lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// The stock half of a goods receipt: serial numbers, lots and expiry dates checked before
// anything is written, the movements a later return finds by their document line.

let t: TestStock;
let main: string;
beforeEach(() => {
  t = openStock();
  main = t.warehouse("ANA");
});
afterEach(() => t.close());

const SOURCE = { type: "commercialdocument.document", id: "receipt-1" };
const receive = (...lines: GoodsLineInput[]) =>
  t.stock.goods.receive({ source: SOURCE, date: "2026-11-09", lines });
const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("not refused");
};
const rows = (sql: string) =>
  t.db
    .prepare(sql)
    .all()
    .map((row) => ({ ...row }));

describe("goods.receive", () => {
  it("writes a movement per serial number and one per lot, named by the document line", () => {
    const serial = t.product("ALT", { tracking: "serial" });
    const lot = t.product("YAG", { tracking: "lot", expiryKind: "use_by" });
    const plain = t.product("FLT");
    const shelf = t.location(main, "A-01");
    const other = t.location(main, "B-01");
    t.stock.policies.save({
      variantId: plain.variantId,
      warehouseId: main,
      defaultLocationId: shelf,
    });
    const receipt = receive(
      {
        ...serial,
        warehouseId: main,
        quantity: units(2),
        unitCost: lira(100),
        sourceLineId: "l1",
        serials: [" S1 ", "", "S2"],
        lot: "P-1",
      },
      {
        ...lot,
        warehouseId: main,
        quantity: units(3),
        unitCost: lira(5),
        sourceLineId: "l2",
        lot: "L-26",
        expiresOn: "2027-12-31",
      },
      {
        ...plain,
        warehouseId: main,
        quantity: units(4),
        sourceLineId: "l3",
        unitCost: null,
      },
      {
        ...plain,
        warehouseId: main,
        quantity: units(1),
        locationId: other,
      },
      { ...plain, warehouseId: main, quantity: units(1), locationId: null }
    );
    expect(receipt.movementIds).toHaveLength(6);
    expect(receipt.received).toEqual([
      { variantId: serial.variantId, warehouseId: main },
      { variantId: lot.variantId, warehouseId: main },
      { variantId: plain.variantId, warehouseId: main },
    ]);
    expect(
      rows(`SELECT m.kind, m.quantity, m.date, m.source_line_id AS line, m.unit_cost AS cost,
              s.serial_no AS serial, t.lot_no AS lot, l.code AS shelf
            FROM stock_movement m LEFT JOIN stock_serial s ON s.id = m.serial_id
            LEFT JOIN stock_lot t ON t.id = m.lot_id LEFT JOIN stock_location l ON l.id = m.location_id
            ORDER BY m.rowid`)
    ).toEqual(
      [
        [units(1), "l1", lira(100), "S1", null, null],
        [units(1), "l1", lira(100), "S2", null, null],
        [units(3), "l2", lira(5), null, "L-26", null],
        [units(4), "l3", 0, null, null, "A-01"],
        [units(1), null, 0, null, null, "B-01"],
        [units(1), null, 0, null, null, null],
      ].map(([quantity, line, cost, no, lotNo, code]) => ({
        kind: "receipt",
        quantity,
        date: "2026-11-09",
        line,
        cost,
        serial: no,
        lot: lotNo,
        shelf: code,
      }))
    );
    // The number keeps the lot it came in.
    expect(
      rows(
        "SELECT t.lot_no AS lot FROM stock_serial s JOIN stock_lot t ON t.id = s.lot_id"
      )
    ).toEqual([{ lot: "P-1" }, { lot: "P-1" }]);
    expect(
      ledgerInvariants(t.db, () => t.stock.verify(false), { forbid: true })
    ).toEqual([]);
    t.stock.reverse(SOURCE);
    expect(t.onHand(plain.variantId, main)).toBe(0);
  });

  it("says every wrong line at once and writes nothing", () => {
    const serial = t.product("ALT", { tracking: "serial" });
    const lot = t.product("YAG", { tracking: "lot", expiryKind: "use_by" });
    const at = { warehouseId: main, quantity: units(2) };
    receive({ ...serial, ...at, serials: ["S1", "S2"] });
    const lines: GoodsLineInput[] = [
      { ...serial, ...at, serials: ["S3"] },
      { ...serial, ...at, serials: ["S4", "s4"] },
      { ...serial, ...at, serials: ["S1", "S5"] },
      { ...serial, ...at },
      { ...lot, ...at },
      { ...lot, ...at, lot: "L1" },
    ];
    const refused = refusal(() => t.stock.goods.check(lines));
    expect(refused).toMatchObject({
      code: "INVALID",
      details: { reason: "serialCount" },
      message: "Seri takibinde her adet için bir seri no yazın.",
    });
    expect(refused.fields).toEqual([
      { field: "lines.0.serials", message: refused.message },
      {
        field: "lines.1.serials",
        message: "s4 seri numarası bu girişte iki kez yazılmış.",
      },
      { field: "lines.2.serials", message: expect.stringContaining("S1") },
      { field: "lines.3.serials", message: refused.message },
      { field: "lines.4.lot", message: "Lot takibinde lot numarasını yazın." },
      {
        field: "lines.5.expiresOn",
        message: "L1 lotunun son kullanma tarihini yazın.",
      },
    ]);
    const before = rows("SELECT COUNT(*) AS n FROM stock_movement");
    expect(refusal(() => receive(...lines)).fields).toEqual(refused.fields);
    expect(rows("SELECT COUNT(*) AS n FROM stock_movement")).toEqual(before);
    expect(() =>
      t.stock.goods.check([{ ...serial, ...at, serials: ["S8", "S9"] }])
    ).not.toThrow();
  });

  it("says a quantity that is not above zero on its own line, with a reason of its own", () => {
    const plain = t.product("FLT");
    const line = (quantity: number): GoodsLineInput => ({
      ...plain,
      warehouseId: main,
      quantity: units(quantity),
    });
    const refused = refusal(() => receive(line(2), line(0), line(-3)));
    expect(refused).toMatchObject({
      code: "INVALID",
      details: { reason: "quantity" },
      message: "Gelen miktar sıfırdan büyük olmalı.",
    });
    expect(refused.fields.map(({ field }) => field)).toEqual([
      "lines.1.quantity",
      "lines.2.quantity",
    ]);
    expect(rows("SELECT COUNT(*) AS n FROM stock_movement")).toEqual([
      { n: 0 },
    ]);
  });

  it("refuses a fraction of a card counted in whole units, when the engine asks for it", () => {
    const strict = openStock({ wholeUnits: true });
    const warehouseId = strict.warehouse("ANA");
    const piece = strict.product("FLT");
    const metre = strict.product("HRT", { baseUnitId: systemUnitId("m") });
    const at = { warehouseId, quantity: units(1.5) };
    expect(
      refusal(() => strict.stock.goods.check([{ ...piece, ...at }]))
    ).toMatchObject({
      code: "INVALID",
      details: { reason: "wholeQuantity" },
      fields: [{ field: "lines.0.quantity" }],
    });
    strict.stock.goods.check([{ ...metre, ...at }]);
    // Without the option a fraction is taken, as it always was.
    const free = t.product("ESK");
    t.stock.goods.check([{ ...free, warehouseId: main, quantity: units(1.5) }]);
    strict.close();
  });

  it("refuses another expiry date for a lot instead of losing it", () => {
    const lot = t.product("YAG", { tracking: "lot", expiryKind: "use_by" });
    const line = (
      lotNo: string,
      expiresOn?: string | null
    ): GoodsLineInput => ({
      ...lot,
      warehouseId: main,
      quantity: units(1),
      lot: lotNo,
      ...(expiresOn === undefined ? {} : { expiresOn }),
    });
    // The second line of a lot needs no date again.
    receive(line("L1", "2027-01-31"), line("l1"));
    receive(line("L1", "2027-01-31"), line("L1", null));
    expect(refusal(() => receive(line("L1", "2027-02-28")))).toMatchObject({
      details: { reason: "expiryDiffers" },
      message:
        "L1 lotunun son kullanma tarihi 31.01.2027 olarak kayıtlı. Tarihi düzeltin ya da başka bir lot numarası yazın.",
      fields: [{ field: "lines.0.expiresOn" }],
    });
    expect(
      refusal(() =>
        t.stock.goods.check([
          line("L2", "2027-01-31"),
          line("L2", "2027-03-31"),
        ])
      ).fields
    ).toMatchObject([{ field: "lines.1.expiresOn" }]);
  });

  it("takes the company's day, and refuses an unknown card and a malformed date", () => {
    const { variantId } = t.product("X");
    const line = { variantId, warehouseId: main, quantity: units(1) };
    t.stock.goods.receive({ source: SOURCE, lines: [line] });
    expect(rows("SELECT date FROM stock_movement")).toEqual([
      { date: "2026-11-10" },
    ]);
    expect(refusal(() => receive({ ...line, variantId: "yok" }))).toMatchObject(
      {
        code: "NOT_FOUND",
        fields: [{ field: "lines.0.variantId" }],
      }
    );
    expect(() => receive({ ...line, expiresOn: "31.12.2027" })).toThrow(
      TypeError
    );
  });
});
