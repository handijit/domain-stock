import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import type { MovementInput, WarehouseId } from "../../lib";
import { createStockService, virtualWarehouseId } from "../../lib/sqlite";
import { DAY, lira, openStock, unit, units } from "../support/db";
import type { TestStock } from "../support/db";

// Stok Takip Programı 1.0's tests/unit/engine/ledger.test.ts at the ledger's level: the
// acceptance scenarios of the engine specification (§15) as the movements the engine writes
// for them. The document flows themselves stay with the engine's copy (tests/TASINMA.md).

const doc = (id: string) => ({ type: "sales.document", id });
const DOC_A = "0193a3c4-7e21-7a3b-9c4d-00000000d0c1";
const DOC_B = "0193a3c4-7e21-7a3b-9c4d-00000000d0c2";
const DOC_C = "0193a3c4-7e21-7a3b-9c4d-00000000d0c3";
const DOC_D = "0193a3c4-7e21-7a3b-9c4d-00000000d0c4";
const LINE = "0193a3c4-7e21-7a3b-9c4d-0000000011e1";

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

describe("stock ledger: the acceptance scenarios of the engine specification (§15)", () => {
  it("keeps the unit a receipt was entered in beside its base quantity, and values the stock", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("P1", {
      units: [{ unitId: unit("koli"), factor: units(12) }],
    });
    const carton = t.card.products.get(productId)?.units[0]?.id ?? null;
    // 5 koli at 120 TL a carton: 10 TL a piece.
    t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: main,
        direction: 1,
        quantity: units(60),
        enteredQuantity: units(5),
        productUnitId: carton,
        unitCost: lira(10),
        kind: "receipt",
      },
    ]);
    t.stock.post(doc(DOC_B), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(7),
        kind: "issue",
      },
    ]);
    expect(t.onHand(variantId, main)).toBe(units(53));
    expect(
      t.stock.queries.status({ filter: "in_stock" }).rows[0]
    ).toMatchObject({
      quantity: units(53),
      value: 53_000,
    });
    const movements = t.stock.queries.movements({ variantId }).rows;
    expect(movements.map((row) => [row.kind, row.quantity])).toEqual([
      ["issue", units(7)],
      ["receipt", units(60)],
    ]);
    expect(movements[1]).toMatchObject({
      enteredQuantity: units(5),
      productUnitId: carton,
    });
    expect(movements[0]).toMatchObject({
      enteredQuantity: units(7),
      productUnitId: null,
    });
  });

  it("keeps every size and colour of a product as its own stock item", () => {
    const main = t.warehouse("MRK");
    const axes = t.card.axes.list();
    const size = axes.find((axis) => axis.name === "Beden")!;
    const color = axes.find((axis) => axis.name === "Renk")!;
    const variants = size.values.slice(0, 5).flatMap((s) =>
      color.values.slice(0, 4).map((c) => ({
        id: null,
        key: `${s.id}|${c.id}`,
        sku: `TS-${s.shortCode}-${c.shortCode}`,
        axisValues: { [size.id]: s.id, [color.id]: c.id },
      }))
    );
    const { productId } = t.product("TS", {
      axisIds: [size.id, color.id],
      variants,
    });
    const detail = t.card.products.get(productId)!;
    expect(detail.variants).toHaveLength(20);
    t.stock.post(
      doc(DOC_A),
      detail.variants.map((variant) => ({
        variantId: variant.id,
        warehouseId: main,
        direction: 1 as const,
        quantity: units(2),
        kind: "receipt" as const,
      }))
    );
    const target = detail.variants[3]!;
    t.stock.post(doc(DOC_B), [
      {
        variantId: target.id,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    expect(t.onHand(target.id, main)).toBe(units(1));
    expect(t.onHand(detail.variants[0]!.id, main)).toBe(units(2));
  });

  it("issues the lot that expires first and never an expired use-by lot", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("MLK", {
      tracking: "lot",
      expiryKind: "use_by",
    });
    const lots = (["L10", "L40", "L90"] as const).map((lotNo, index) =>
      t.stock.lots.getOrCreate({
        productId,
        lotNo,
        expiresOn: ["2026-11-20", "2026-12-20", "2027-02-08"][index]!,
      })
    );
    t.stock.post(
      doc(DOC_A),
      lots.map((lotId) => ({
        variantId,
        warehouseId: main,
        lotId,
        direction: 1 as const,
        quantity: units(10),
        kind: "receipt" as const,
      }))
    );
    const sale = t.stock.allocate({
      variantId,
      warehouseId: main,
      quantity: units(12),
    });
    expect(sale).toEqual({
      parts: [
        { locationId: null, lotId: lots[0], quantity: units(10) },
        { locationId: null, lotId: lots[1], quantity: units(2) },
      ],
      missing: 0,
      onHand: units(30),
    });
    t.stock.post(
      doc(DOC_B),
      sale.parts.map((part) => ({
        variantId,
        warehouseId: main,
        lotId: part.lotId,
        direction: -1 as const,
        quantity: part.quantity,
        kind: "issue" as const,
      }))
    );
    expect(
      t.stock.queries.byLot(variantId).map((row) => [row.lotNo, row.quantity])
    ).toEqual([
      ["L40", units(8)],
      ["L90", units(10)],
    ]);
    t.advance(60 * DAY);
    // L40 has now expired (use-by): only L90 can be issued.
    expect(
      t.stock.allocate({ variantId, warehouseId: main, quantity: units(11) })
    ).toMatchObject({
      missing: units(1),
      onHand: units(10),
    });
    expect(
      t.stock.allocate({ variantId, warehouseId: main, quantity: units(10) })
        .parts
    ).toEqual([{ locationId: null, lotId: lots[2], quantity: units(10) }]);
  });

  it("asks for the lot number", () => {
    const { productId } = t.product("MLK", {
      tracking: "lot",
      expiryKind: "best_before",
    });
    const error = thrown(() =>
      t.stock.lots.getOrCreate({ productId, lotNo: "  " })
    );
    expect(isStockError(error) && error.code).toBe("INVALID");
    expect(error.message).toBe("Lot numarasını yazın.");
  });

  it("keeps a serial number that only ever moved in the scrap warehouse in no place", () => {
    const scrap = virtualWarehouseId("scrap");
    const { variantId } = t.product("TEL", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "SN-1" });
    t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: scrap,
        serialId,
        direction: 1,
        quantity: units(1),
        kind: "scrap",
      },
    ]);
    expect(t.stock.serials.get(serialId)).toMatchObject({
      status: "scrapped",
      warehouseId: scrap,
    });
    expect(t.stock.verify(false).differences).toBe(0);
  });

  it("refuses a serial number coming in while it is in stock", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const { variantId } = t.product("TEL", { tracking: "serial" });
    const serialId = t.stock.serials.register({ variantId, serialNo: "SN-1" });
    t.move({ variantId, warehouseId: main, serialId, quantity: units(1) });
    const again = thrown(() =>
      t.move({ variantId, warehouseId: other, serialId, quantity: units(1) })
    );
    expect(isStockError(again) && again.code).toBe("INVALID");
    expect(again.message).toBe("SN-1 seri numarası zaten stokta.");
    expect(t.onHand(variantId, other)).toBe(0);
  });

  it("tracks serial numbers one by one", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("PHONE", { tracking: "serial" });
    const numbers = Array.from(
      { length: 10 },
      (_, index) => `35000000000000${String(index)}`
    );
    const serials = numbers.map((serialNo) =>
      t.stock.serials.register({ variantId, serialNo })
    );
    t.stock.post(
      doc(DOC_A),
      serials.map((serialId) => ({
        variantId,
        warehouseId: main,
        serialId,
        direction: 1 as const,
        quantity: units(1),
        kind: "receipt" as const,
      }))
    );
    expect(
      t.stock.serials.inboundProblem(variantId, numbers[0]!)
    ).toMatchObject({
      code: "in_stock",
      message: `${numbers[0]!} seri numarası zaten stokta.`,
    });
    const sell = (serialId: string) =>
      t.stock.post(doc(DOC_B), [
        {
          variantId,
          warehouseId: main,
          serialId,
          direction: -1,
          quantity: units(1),
          kind: "issue",
        },
      ]);
    sell(serials[1]!);
    expect(t.stock.serials.get(serials[1]!)).toMatchObject({
      status: "sold",
      warehouseId: null,
    });
    // Sold: it is not in stock any more, so it cannot leave again.
    const resale = thrown(() => sell(serials[1]!));
    expect(isStockError(resale) && resale.code).toBe("INVALID");
    expect(resale.message).toBe(
      `${numbers[1]!} seri numarası daha önce satılmış ya da çıkmış.`
    );
    expect(t.onHand(variantId, main)).toBe(units(9));
    const twoAtOnce = thrown(() =>
      t.stock.post(doc(DOC_C), [
        {
          variantId,
          warehouseId: main,
          serialId: serials[2]!,
          direction: -1,
          quantity: units(2),
          kind: "issue",
        },
      ])
    );
    expect(isStockError(twoAtOnce) && twoAtOnce.code).toBe("INVALID");
    expect(twoAtOnce.message).toBe(
      "Ürün PHONE: seri numaralı üründe her satır bir adettir."
    );
  });

  it("keeps a transfer on the road until it is received, and writes off a shortfall", () => {
    const a = t.warehouse("A");
    const b = t.warehouse("B");
    const transit = virtualWarehouseId("transit");
    const scrap = virtualWarehouseId("scrap");
    const { variantId } = t.product("X");
    t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: a,
        direction: 1,
        quantity: units(100),
        unitCost: lira(5),
        kind: "receipt",
      },
    ]);
    const line = { variantId, sourceLineId: LINE, quantity: units(100) };
    t.stock.post(doc(DOC_B), [
      { ...line, warehouseId: a, direction: -1, kind: "transfer_out" },
      { ...line, warehouseId: transit, direction: 1, kind: "transfer_in" },
    ]);
    expect([
      t.onHand(variantId, a),
      t.onHand(variantId, transit),
      t.onHand(variantId, b),
    ]).toEqual([0, units(100), 0]);
    const received = { variantId, sourceLineId: LINE, quantity: units(96) };
    t.stock.post(doc(DOC_B), [
      { ...received, warehouseId: transit, direction: -1, kind: "transfer_in" },
      { ...received, warehouseId: b, direction: 1, kind: "transfer_in" },
    ]);
    expect([t.onHand(variantId, transit), t.onHand(variantId, b)]).toEqual([
      units(4),
      units(96),
    ]);
    const reason = t.stock.reasons.list("transfer")[0]!.id;
    const lost = {
      variantId,
      sourceLineId: LINE,
      quantity: units(4),
      reasonId: reason,
    };
    t.stock.post(doc(DOC_B), [
      { ...lost, warehouseId: transit, direction: -1, kind: "scrap" },
      { ...lost, warehouseId: scrap, direction: 1, kind: "scrap" },
    ]);
    expect([t.onHand(variantId, transit), t.onHand(variantId, scrap)]).toEqual([
      0,
      units(4),
    ]);
    // Goods on the way and written off: neither is on hand for the average.
    expect(t.stock.onHand(variantId)).toBe(units(96));
  });

  it("refuses to issue more than the warehouse holds, and lets 'warn' go through on request", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    t.move({ variantId, warehouseId: main, quantity: units(3) });
    const issue: MovementInput = {
      variantId,
      warehouseId: main,
      direction: -1,
      quantity: units(5),
      kind: "issue",
    };
    const refused = thrown(() => t.stock.post(doc(DOC_A), [issue]));
    expect(isStockError(refused) && refused.code).toBe("BLOCKED");
    expect(refused.message).toBe(
      "Depoda yeterli stok yok: Ürün X (MRK: 2 eksik)."
    );
    expect(
      (refused as unknown as { details: { shortages: { quantity: number }[] } })
        .details
    ).toMatchObject({
      shortages: [{ quantity: units(3), after: units(-2) }],
      confirmable: false,
    });
    expect(t.onHand(variantId, main)).toBe(units(3));
    t.setPolicy("warn");
    const warned = thrown(() => t.stock.post(doc(DOC_A), [issue]));
    expect(warned.message).toBe(
      "Stok eksiye düşecek: Ürün X (MRK: 2 eksik). Yine de yazmak için onaylayın."
    );
    expect(
      (warned as unknown as { details: { confirmable: boolean } }).details
        .confirmable
    ).toBe(true);
    t.stock.post(doc(DOC_A), [issue], { allowNegative: true });
    expect(t.onHand(variantId, main)).toBe(units(-2));
    t.setPolicy("allow");
    t.stock.post(doc(DOC_B), [issue]);
    expect(t.onHand(variantId, main)).toBe(units(-7));
  });

  it("never takes a lot below zero, whatever the policy", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("L", { tracking: "lot" });
    const lotId = t.stock.lots.getOrCreate({ productId, lotNo: "A1" });
    t.move({ variantId, warehouseId: main, lotId, quantity: units(1) });
    t.setPolicy("allow");
    const refused = thrown(() =>
      t.stock.post(doc(DOC_A), [
        {
          variantId,
          warehouseId: main,
          lotId,
          direction: -1,
          quantity: units(2),
          kind: "issue",
        },
      ])
    );
    expect(refused.message).toBe(
      "Lot ya da seri izlenen üründe stok eksiye düşemez: Ürün L (MRK, A1 lotu: 1 eksik)."
    );
  });

  it("moves the average cost with each receipt and values issues at it", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    t.move({
      variantId,
      warehouseId: main,
      quantity: units(10),
      unitCost: lira(10),
    });
    t.move({
      variantId,
      warehouseId: main,
      quantity: units(30),
      unitCost: lira(20),
    });
    // (10 × 10 TL + 30 × 20 TL) / 40 = 17,50 TL
    expect(t.stock.averageCost(variantId)).toBe(lira(17.5));
    const [issue] = t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(5),
        kind: "issue",
      },
    ]);
    expect(t.stock.movement(issue!)).toMatchObject({
      unitCost: lira(17.5),
      avgCostAfter: lira(17.5),
    });
    expect(t.stock.averageCost(variantId)).toBe(lira(17.5));
    // A receipt without a price takes the average; only a priced one moves it.
    t.move({
      variantId,
      warehouseId: main,
      quantity: units(5),
      unitCost: null,
    });
    expect(t.stock.averageCost(variantId)).toBe(lira(17.5));
  });

  it("moves the average only for a priced opening or receipt coming in", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("SUBE");
    const { variantId } = t.product("X");
    t.move({
      variantId,
      warehouse: main,
      warehouseId: main,
      quantity: units(10),
      unitCost: lira(10),
    } as never);
    expect(t.stock.averageCost(variantId)).toBe(lira(10));
    // 1.x's documents hand a price to every inbound line (an adjustment, a sales return, a
    // transfer's receiving half): only the costed kinds may move the average with it.
    for (const kind of [
      "adjustment_in",
      "sales_return",
      "transfer_in",
      "count_surplus",
      "custody_return",
    ] as const) {
      const [id] = t.stock.post(doc(DOC_A), [
        {
          variantId,
          warehouseId: other,
          direction: 1,
          quantity: units(10),
          unitCost: lira(90),
          kind,
        },
      ]);
      expect(t.stock.movement(id!)).toMatchObject({
        unitCost: lira(10),
        avgCostAfter: lira(10),
      });
      expect(t.stock.averageCost(variantId)).toBe(lira(10));
    }
    // A costed kind going out (as a hand-written reversal would) takes the average too.
    const [out] = t.stock.post(doc(DOC_B), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(5),
        unitCost: lira(90),
        kind: "receipt",
      },
    ]);
    expect(t.stock.movement(out!)).toMatchObject({
      unitCost: lira(10),
      avgCostAfter: lira(10),
    });
    expect(t.stock.averageCost(variantId)).toBe(lira(10));
    // A priced opening does move it: (55 × 10 TL + 5 × 70 TL) / 60 = 15 TL.
    t.stock.post(doc(DOC_C), [
      {
        variantId,
        warehouseId: main,
        direction: 1,
        quantity: units(5),
        unitCost: lira(70),
        kind: "opening",
      },
    ]);
    expect(t.stock.averageCost(variantId)).toBe(lira(15));
  });

  it("cancels with reversing movements and the ledger always matches the balances", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const { variantId } = t.product("X");
    t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: main,
        direction: 1,
        quantity: units(20),
        unitCost: lira(1),
        kind: "receipt",
      },
    ]);
    t.stock.post(doc(DOC_B), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(5),
        kind: "issue",
      },
    ]);
    t.stock.post(doc(DOC_C), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(5),
        kind: "transfer_out",
      },
      {
        variantId,
        warehouseId: other,
        direction: 1,
        quantity: units(5),
        kind: "transfer_in",
      },
    ]);
    const reversed = t.stock.reverse(doc(DOC_B));
    expect(reversed).toHaveLength(1);
    expect(t.stock.movement(reversed[0]!)).toMatchObject({
      direction: 1,
      kind: "issue",
      note: "İptal",
      source: doc(DOC_B),
    });
    expect(t.onHand(variantId, main)).toBe(units(15));
    // Reversed once: nothing is left to reverse.
    expect(t.stock.reverse(doc(DOC_B))).toEqual([]);
    // Undoing the receipt would leave 15 - 20 = -5: refused while negative stock is forbidden.
    const refused = thrown(() => t.stock.reverse(doc(DOC_A)));
    expect(isStockError(refused) && refused.code).toBe("BLOCKED");
    expect(refused.message).toBe(
      "İptal stoğu eksiye düşürür: Ürün X (MRK: 5 eksik). Önce stoğu yerine getirin."
    );
    expect(t.stock.verify(false)).toEqual({
      checkedRows: 2,
      differences: 0,
      rebuilt: false,
    });
    t.db.exec("UPDATE stock_balance SET quantity = quantity + 1");
    expect(t.stock.verify(false).differences).toBeGreaterThan(0);
    expect(t.stock.verify(true)).toMatchObject({ rebuilt: true });
    expect(t.stock.verify(false).differences).toBe(0);
    expect(t.stock.movementsOf(doc(DOC_B)).map((row) => row.direction)).toEqual(
      [-1, 1]
    );
  });

  it("refuses a shortage on a lot whatever the policy, even on an item no longer lot-tracked", () => {
    const main = t.warehouse("MRK");
    const { productId, variantId } = t.product("SUT", { tracking: "lot" });
    const lotId = t.stock.lots.getOrCreate({ productId, lotNo: "L1" });
    t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: main,
        direction: 1,
        quantity: units(10),
        unitCost: lira(1),
        kind: "receipt",
        lotId,
      },
    ]);
    t.stock.post(doc(DOC_B), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(4),
        kind: "issue",
        lotId,
      },
    ]);
    // A lot on an item whose tracking was cleared behind the card's back (the card refuses the
    // change once the item moved): a shortage on a lot key is refused all the same.
    t.db
      .prepare("UPDATE product_product SET tracking = 'none' WHERE id = ?")
      .run(productId);
    t.setPolicy("allow");
    const refused = thrown(() => t.stock.reverse(doc(DOC_A)));
    expect(isStockError(refused) && refused.code).toBe("BLOCKED");
    expect(refused.message).toBe(
      "İptal edilemez; lot ya da seri izlenen üründe stok eksiye düşer: Ürün SUT (MRK, L1 lotu: 4 eksik). Önce bu ürünlerin sonraki çıkışlarını iptal edin ya da yeniden giriş yapın."
    );
    expect(
      (refused as unknown as { details: { confirmable: boolean } }).details
        .confirmable
    ).toBe(false);
    expect(t.onHand(variantId, main)).toBe(units(6));
    expect(lotId).not.toBe("");
  });

  it("writes scrap off into the scrap warehouse", () => {
    const main = t.warehouse("MRK");
    const scrap = virtualWarehouseId("scrap");
    const { variantId } = t.product("X");
    t.move({ variantId, warehouseId: main, quantity: units(4) });
    const reasonId = t.stock.reasons.list("scrap")[0]!.id;
    t.stock.post(doc(DOC_D), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "scrap",
        reasonId,
      },
      {
        variantId,
        warehouseId: scrap,
        direction: 1,
        quantity: units(1),
        kind: "scrap",
        reasonId,
      },
    ]);
    expect(t.onHand(variantId, main)).toBe(units(3));
    expect(t.stock.onHand(variantId)).toBe(units(3));
  });
});

describe("the average cost when a costed receipt is taken back", () => {
  const receive = (
    warehouseId: WarehouseId,
    variantId: string,
    id: string,
    n: number,
    cost: number
  ) =>
    t.stock.post(doc(id), [
      {
        variantId,
        warehouseId,
        direction: 1,
        quantity: units(n),
        unitCost: lira(cost),
        kind: "receipt",
      },
    ]);

  it("takes the receipt's own value out of the pool", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    receive(main, variantId, DOC_A, 10, 10);
    receive(main, variantId, DOC_B, 10, 20);
    expect(t.stock.averageCost(variantId)).toBe(lira(15));
    const [reversal] = t.stock.reverse(doc(DOC_B));
    expect(t.stock.movement(reversal!)).toMatchObject({
      unitCost: lira(20),
      avgCostAfter: lira(10),
    });
    expect(t.stock.averageCost(variantId)).toBe(lira(10));
  });

  it("goes back to the average before the receipt when the pool cannot give the value back", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    receive(main, variantId, DOC_A, 10, 10);
    receive(main, variantId, DOC_B, 10, 100);
    // 15 left at the raised average (55 TL): the pool is worth less than the receipt's 1000 TL.
    t.stock.post(doc(DOC_C), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(5),
        kind: "issue",
      },
    ]);
    t.stock.reverse(doc(DOC_B));
    expect(t.stock.averageCost(variantId)).toBe(lira(10));
    // Nothing left at all: the average before the first receipt, none.
    t.stock.reverse(doc(DOC_C));
    t.setPolicy("allow");
    t.stock.reverse(doc(DOC_A));
    expect(t.stock.averageCost(variantId)).toBe(0);
  });

  it("leaves the average alone for a receipt into the scrap warehouse", () => {
    const { variantId } = t.product("X");
    const main = t.warehouse("MRK");
    receive(main, variantId, DOC_A, 10, 10);
    receive(virtualWarehouseId("scrap"), variantId, DOC_B, 10, 30);
    expect(t.stock.averageCost(variantId)).toBe(lira(20));
    t.stock.reverse(doc(DOC_B));
    expect(t.stock.averageCost(variantId)).toBe(lira(20));
  });
});

describe("post", () => {
  it("refuses what is not a movement", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    const base = {
      variantId,
      warehouseId: main,
      direction: 1 as const,
      kind: "receipt" as const,
    };
    expect(() => t.stock.post(null, [{ ...base, quantity: units(0) }])).toThrow(
      TypeError
    );
    expect(() =>
      t.stock.post(null, [{ ...base, quantity: 1.5 as never }])
    ).toThrow(TypeError);
    expect(() =>
      t.stock.post(null, [
        { ...base, quantity: units(1), direction: 0 as never },
      ])
    ).toThrow(TypeError);
    expect(() =>
      t.stock.post(null, [
        { ...base, quantity: units(1), kind: "gift" as never },
      ])
    ).toThrow(TypeError);
    const missing = thrown(() =>
      t.stock.post(null, [
        {
          ...base,
          quantity: units(1),
          variantId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
        },
      ])
    );
    expect(isStockError(missing) && missing.code).toBe("NOT_FOUND");
    expect(t.stock.post(null, [])).toEqual([]);
    expect(t.events).toEqual([]);
  });

  it("tells the program what it wrote, and keeps every field of a movement", () => {
    const main = t.warehouse("MRK");
    const { variantId } = t.product("X");
    const location = t.location(main, "A-01");
    const [id] = t.stock.post(doc(DOC_A), [
      {
        variantId,
        warehouseId: main,
        locationId: location,
        direction: 1,
        quantity: units(2),
        kind: "adjustment_in",
        isManual: true,
        note: "elle",
        occurredAt: "2026-11-01T10:00:00.000Z",
        date: "2026-11-01",
        deviceId: 7,
        sourceLineId: LINE,
      },
    ]);
    expect(t.events).toEqual([
      {
        type: "stock.movement.posted",
        source: doc(DOC_A),
        movementIds: [id],
        variantIds: [variantId],
      },
    ]);
    expect(t.stock.movement(id!)).toMatchObject({
      occurredAt: "2026-11-01T10:00:00.000Z",
      date: "2026-11-01",
      locationId: location,
      isManual: true,
      note: "elle",
      deviceId: 7,
      createdBy: "u1",
      sourceLineId: LINE,
      reversesId: null,
    });
    expect(t.stock.movement("0193a3c4-7e21-7a3b-9c4d-0000000000ff")).toBeNull();
  });

  it("dates a movement by the company's day", () => {
    const late = openStock({}, { start: Date.parse("2026-11-10T22:30:00Z") });
    const main = late.warehouse("MRK");
    const { variantId } = late.product("X");
    const id = late.move({ variantId, warehouseId: main });
    // 01:30 in Istanbul is already the 11th.
    expect(late.stock.movement(id)?.date).toBe("2026-11-11");
    late.close();
  });
});

describe("a count taken back under a later one", () => {
  const count = (id: string) => ({ type: "stock.correction", id });

  it("is refused with onlyLatest until the later one is taken back", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("SUBE");
    const { variantId } = t.product("X", { name: "Filtre" });
    const post = (id: string, quantity: number, warehouseId = main) =>
      t.stock.post(count(id), [
        {
          variantId,
          warehouseId,
          direction: 1,
          quantity: units(quantity),
          kind: "count_surplus",
        },
      ]);
    post(DOC_A, 10);
    post(DOC_B, 5);
    // Another warehouse's count and another kind of document stand in no one's way.
    post(DOC_C, 5, other);
    t.stock.post(doc(DOC_D), [
      {
        variantId,
        warehouseId: main,
        direction: -1,
        quantity: units(1),
        kind: "issue",
      },
    ]);
    expect(t.stock.isSuperseded(count(DOC_A))).toBe(true);
    expect(t.stock.isSuperseded(count(DOC_B))).toBe(false);
    const refused = thrown(() =>
      t.stock.reverse(count(DOC_A), { onlyLatest: true })
    );
    expect(refused).toMatchObject({
      code: "BLOCKED",
      details: { reason: "superseded" },
      message:
        "Filtre için bundan sonra yeni bir kayıt var; geri alınırsa stok yanlış olur. Önce sonraki kaydı geri alın.",
    });
    expect(t.onHand(variantId, main)).toBe(units(14));
    t.stock.reverse(count(DOC_B), { onlyLatest: true });
    expect(t.stock.isSuperseded(count(DOC_A))).toBe(false);
    t.setPolicy("allow");
    t.stock.reverse(count(DOC_A), { onlyLatest: true });
    expect(t.onHand(variantId, main)).toBe(units(-1));
  });
});

describe("whole units", () => {
  it("a fraction is refused, one left from before is evened out", () => {
    const old = t.warehouse("MRK");
    const { variantId } = t.product("X", { name: "Filtre" });
    t.move({ variantId, warehouseId: old, quantity: units(2.5) });
    const strict = createStockService(t.data, { wholeUnits: true });
    const issue = (quantity: number) =>
      strict.post(doc(DOC_A), [
        {
          variantId,
          warehouseId: old,
          direction: -1,
          quantity: units(quantity),
          kind: "issue",
        },
      ]);
    expect(thrown(() => issue(0.7))).toMatchObject({
      code: "INVALID",
      details: { reason: "wholeQuantity" },
      fields: [
        {
          field: "quantity",
          message: "Filtre tam sayıyla sayılır; miktarı küsuratsız yazın.",
        },
      ],
    });
    issue(1);
    issue(0.5);
    expect(t.onHand(variantId, old)).toBe(units(1));
    // What was written before the option is still taken back as it was written.
    strict.reverse(doc(DOC_A));
    expect(t.onHand(variantId, old)).toBe(units(2.5));
  });
});
