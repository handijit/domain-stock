import type {
  PartLabelSize,
  ShelfLabelSize as BarcodeShelfLabelSize,
} from "@handijitcom/barcode";
import { productRecord } from "@handijitcom/domain-product/sqlite";
import type { Price4 } from "@handijitcom/decimal";
import type { ProductInput } from "@handijitcom/domain-product";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "vitest";

import {
  isStockError,
  ITEM_LABEL_SIZES,
  SHELF_LABEL_SIZES,
  STOCK_TERMS,
} from "../../lib";
import type {
  ItemLabelSize,
  ShelfLabelSize,
  StockDocumentQuery,
  StockError,
} from "../../lib";
import { stockItem } from "../../lib/sqlite";
import type { StockItemOptions } from "../../lib/sqlite";
import { lira, openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

type Opened = { label: string; view: string };

let t: TestStock;
let main: string;
beforeEach(() => {
  t = openStock();
  main = t.warehouse("ANA", "Ana depo");
});
afterEach(() => t.close());

const SUPPLIER = "0193a3c4-7e21-7a3b-9c4d-0000000000aa";
const open = (options: Partial<StockItemOptions<Opened>> = {}) =>
  stockItem<Opened>(t.data, t.card, t.stock, {
    warehouse: () => main,
    supplierName: (id) => (id === SUPPLIER ? "Yedek Parça A" : null),
    ...options,
  });
const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("not refused");
};
/** A card with a purchase price. */
const priced = (
  code: string,
  purchasePrice: Price4,
  options: Partial<ProductInput> = {}
) =>
  t.product(code, {
    variants: [{ id: null, key: "v", sku: code, purchasePrice }],
    ...options,
  });
const labels = (html: string) => html.match(/<section class="hdl-label/g);

describe("stockItem: the card's page", () => {
  it("reads a card without stock, then with its settings, stock and lots", () => {
    const items = open({ onOrder: () => units(5) });
    const { productId: product, variantId } = t.product("FLT-1", {
      name: "Yağ filtresi",
      brand: "Bosch",
      barcode: "8690000000017",
      tracking: "lot",
    });
    expect(open().view({ product })).toMatchObject({
      id: product,
      variantId,
      code: "FLT-1",
      name: "Yağ filtresi",
      brand: "Bosch",
      unit: "adet",
      tracksStock: true,
      tracking: "lot",
      barcode: "8690000000017",
      averageCost: 0,
      shelf: null,
      shelfItems: 0,
      critical: null,
      supplier: null,
      belowCritical: false,
      stock: { onHand: 0, reserved: 0, onOrder: null, available: 0 },
      locations: [],
      lots: [],
    });
    items.settings({
      product,
      shelf: " A-01 ",
      critical: units(6),
      supplier: SUPPLIER,
    });
    const second = t.warehouse("SB", "Şube");
    const source = { type: "test.receipt", id: "r" };
    const line = { variantId, unitCost: lira(10) };
    t.stock.goods.receive({
      source,
      lines: [
        { ...line, warehouseId: main, quantity: units(2), lot: "L2" },
        {
          ...line,
          warehouseId: second,
          quantity: units(1),
          lot: "L1",
          expiresOn: "2027-01-31",
        },
      ],
    });
    t.stock.reserve({
      source: { type: "workorder.line", id: "w" },
      variantId,
      warehouseId: main,
      quantity: units(1),
    });
    const seen = items.view({ product });
    expect(seen).toMatchObject({
      averageCost: lira(10),
      shelf: { code: "A-01" },
      shelfItems: 1,
      critical: units(6),
      supplier: { id: SUPPLIER, name: "Yedek Parça A" },
      stock: {
        onHand: units(3),
        reserved: units(1),
        onOrder: units(5),
        available: units(2),
      },
      belowCritical: true,
      locations: [
        { warehouse: "Ana depo", shelf: "A-01", onHand: units(2) },
        { warehouse: "Şube", shelf: null, onHand: units(1) },
      ],
    });
    expect(
      seen.lots.map((lot) => [lot.lotNo, lot.expiresOn, lot.status, lot.onHand])
    ).toEqual([
      ["L1", "2027-01-31", "released", units(1)],
      ["L2", null, "released", units(2)],
    ]);
    // A supplier the engine no longer knows is shown as none.
    expect(open({ supplierName: () => null }).view({ product }).supplier).toBe(
      null
    );
    expect(
      stockItem(t.data, t.card, t.stock, { warehouse: () => main }).view({
        product,
      }).supplier
    ).toBeNull();
    expect(items.belowCritical()).toEqual([product]);
    items.settings({ product, critical: units(3) });
    expect(items.belowCritical()).toEqual([]);
  });

  it("keeps the settings left out and the policy's other fields", () => {
    const items = open();
    const { productId: product, variantId } = t.product("P1");
    t.stock.policies.save({
      variantId,
      warehouseId: main,
      maxQty: units(9),
      orderMultiple: units(3),
      leadDays: 4,
    });
    items.settings({ product, shelf: "A-01", critical: units(2) });
    // A code is one shelf however it is written.
    items.settings({ product, shelf: "a-01" });
    items.settings({ product, supplier: SUPPLIER });
    expect(t.stock.locations.list(main)).toHaveLength(1);
    expect(t.stock.policies.get(variantId, main)).toMatchObject({
      minQty: units(2),
      maxQty: units(9),
      orderMultiple: units(3),
      leadDays: 4,
      supplierId: SUPPLIER,
    });
    items.settings({ product, shelf: null, critical: null, supplier: null });
    expect(items.view({ product })).toMatchObject({
      shelf: null,
      critical: null,
      supplier: null,
    });
    expect(
      refusal(() => items.settings({ product, supplier: "yok" }))
    ).toMatchObject({ code: "NOT_FOUND", fields: [{ field: "supplier" }] });
    expect(
      refusal(() =>
        stockItem(t.data, t.card, t.stock, { warehouse: () => main }).settings({
          product,
          supplier: SUPPLIER,
        })
      ).details
    ).toEqual({ reason: "supplierNotFound" });
  });
});

describe("stockItem: stock by hand and the movements", () => {
  it("enters stock onto the named shelf, then onto the card's own", () => {
    const onReceived = vi.fn();
    const items = open({ onReceived });
    const { productId: product, variantId } = priced("P1", lira(40));
    items.enter({
      product,
      quantity: units(4),
      shelf: "B-02",
      note: " Sayımda bulundu ",
    });
    expect(onReceived).toHaveBeenCalledWith({ variantId, warehouseId: main });
    expect(items.view({ product })).toMatchObject({
      shelf: { code: "B-02" },
      averageCost: lira(40),
    });
    items.enter({ product, quantity: units(1) });
    // Another shelf named later does not move the card's own.
    items.enter({ product, quantity: units(2), shelf: "C-01" });
    expect(items.view({ product })).toMatchObject({
      shelf: { code: "B-02" },
      locations: [
        { shelf: "B-02", onHand: units(5) },
        { shelf: "C-01", onHand: units(2) },
      ],
    });
    const page = items.movements({ product });
    expect(page.total).toBe(3);
    expect(page.rows[2]).toEqual({
      id: expect.any(String),
      date: "2026-11-10",
      kind: "opening",
      direction: 1,
      quantity: units(4),
      warehouse: "Ana depo",
      shelf: "B-02",
      lotNo: null,
      serialNo: null,
      note: "Sayımda bulundu",
      document: null,
    });
    expect(items.movements({ product, offset: 1, limit: 1 }).rows).toEqual([
      page.rows[1],
    ]);
    for (const query of [{ offset: -1 }, { limit: 0 }, { limit: 501 }])
      expect(() => items.movements({ product, ...query })).toThrow(TypeError);
  });

  it("tells one piece's movements among its product's", () => {
    const items = open();
    const ring = t.product("YZK", { tracking: "serial" });
    const [first, second] = ["T-1", "T-2"].map((serialNo) => {
      const serialId = t.stock.serials.register({
        variantId: ring.variantId,
        serialNo,
      });
      t.stock.post({ type: "test.receipt", id: serialNo }, [
        {
          variantId: ring.variantId,
          warehouseId: main,
          direction: 1,
          quantity: units(1),
          kind: "receipt",
          serialId,
        },
      ]);
      return serialId;
    });
    expect(items.movements({ product: ring.productId }).total).toBe(2);
    for (const [serial, serialNo] of [
      [first, "T-1"],
      [second, "T-2"],
    ] as const)
      expect(
        items.movements({ product: ring.productId, serial: serial as never })
      ).toMatchObject({ total: 1, rows: [{ serialNo }] });
  });

  it("enters at the price without VAT, and at the average when the card has no lira price", () => {
    const items = open();
    const costOf = (product: string) => items.view({ product }).averageCost;
    const enter = (product: string) =>
      items.enter({ product, quantity: units(1) });
    const gross = priced("G", lira(120), {
      priceIncludesVat: true,
      vatRate: 2000 as never,
    }).productId;
    enter(gross);
    expect(items.view({ product: gross }).priceIncludesVat).toBe(true);
    expect(costOf(gross)).toBe(lira(100));
    // A card without a rate of its own takes the company's (%20 here).
    const free = priced("F", lira(120), { priceIncludesVat: true }).productId;
    enter(free);
    expect(items.view({ product: free }).vatRate).toBe(2000);
    expect(costOf(free)).toBe(lira(100));
    for (const card of [
      priced("USD", lira(7), { currency: "USD" }),
      t.product("NONE"),
    ]) {
      t.move({ ...card, warehouseId: main, unitCost: lira(50) });
      enter(card.productId);
      expect(costOf(card.productId)).toBe(lira(50));
    }
  });

  it("enters into another warehouse, and an import's opening is taken back", () => {
    const items = open();
    const depot = t.warehouse("DEP", "Depo");
    const { productId: product } = t.product("P1");
    const source = { type: "product.product", id: product };
    items.enter({ product, quantity: units(3), warehouse: depot, source });
    expect(items.view({ product })).toMatchObject({
      shelf: null,
      locations: [{ warehouse: "Depo", shelf: null, onHand: units(3) }],
    });
    t.stock.reverse(source);
    expect(items.view({ product }).stock.onHand).toBe(0);
    expect(t.card.products.remove([product]).skipped).toEqual([]);
  });

  it("refuses what keeps no stock, what is tracked and what is gone", () => {
    const items = open({ term: STOCK_TERMS.part });
    const labour = t.product("ISC", { kind: "service" }).productId;
    expect(
      refusal(() => items.settings({ product: labour, shelf: "A" }))
    ).toMatchObject({
      code: "WRONG_STATUS",
      details: { reason: "itemNotStocked" },
    });
    const serial = t.product("SER", { tracking: "serial" }).productId;
    expect(
      refusal(() => items.enter({ product: serial, quantity: units(1) }))
    ).toMatchObject({
      code: "WRONG_STATUS",
      details: { reason: "itemTracked" },
      message: "Seri ya da lot izlenen parça stoğa mal kabulle girer.",
    });
    expect(refusal(() => items.view({ product: "yok" }))).toMatchObject({
      code: "NOT_FOUND",
      details: { reason: "itemNotFound" },
      message:
        "Parça bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    });
    // A refused entry leaves no shelf behind.
    const { productId: product } = t.product("P1");
    expect(() =>
      items.enter({ product, quantity: 0 as never, shelf: "Z-9" })
    ).toThrow();
    expect(t.stock.locations.list(main)).toEqual([]);
  });

  it("asks for a page's documents once, of the movements that have a source", () => {
    const documentOf = vi.fn(
      (movements: readonly StockDocumentQuery[]) =>
        new Map(
          movements
            .filter(({ source }) => source.type === "doc")
            .map(({ movementId, source, sourceLineId }) => [
              movementId,
              { label: `${source.id}/${String(sourceLineId)}`, view: "doc" },
            ])
        )
    );
    const items = open({ documentOf });
    const { productId: product, variantId } = t.product("P1", {
      tracking: "serial",
    });
    items.movements({ product });
    expect(documentOf).not.toHaveBeenCalled();
    const line = { variantId, warehouseId: main, quantity: units(1) };
    t.stock.goods.receive({
      source: { type: "doc", id: "MKB-1" },
      lines: [{ ...line, serials: ["S1"], sourceLineId: "l1" }],
    });
    t.stock.goods.receive({
      source: { type: "other", id: "x" },
      lines: [{ ...line, serials: ["S2"] }],
    });
    expect(
      items
        .movements({ product })
        .rows.map((row) => [row.serialNo, row.document])
    ).toEqual([
      ["S2", null],
      ["S1", { label: "MKB-1/l1", view: "doc" }],
    ]);
    expect(documentOf).toHaveBeenCalledTimes(1);
  });
});

describe("stockItem: the labels", () => {
  it("lays out the item label (50×30) with its code or its barcode", () => {
    const { productId: product } = t.product("AMR-1", {
      name: "Amortisör ön",
      brand: "Sachs",
      barcode: "8690000000024",
      codes: [{ kind: "oem", code: "313 584" }],
    } as never);
    const items = open({ term: STOCK_TERMS.part });
    const label = items.itemLabel({ product, count: 2 });
    expect(label).toMatchObject({
      title: "Parça etiketi",
      widthMm: 50,
      heightMm: 30,
    });
    expect(labels(label.html)).toHaveLength(2);
    expect(label.html).toContain("Sachs · 313 584");
    expect(label.html).toContain('aria-label="AMR-1"');
    expect(label.html).not.toContain(">Raf ");
    items.settings({ product, shelf: "C-03" });
    const coded = open({ labelCode: "barcode", fontCss: "/* fonts */" });
    const second = coded.itemLabel({ product });
    expect(second.title).toBe("Ürün etiketi");
    expect(second.html).toContain('aria-label="8690000000024"');
    expect(second.html).toContain("Raf C-03");
    expect(second.html).toContain("/* fonts */");
    const bare = t.product("KOD-2").productId;
    expect(coded.itemLabel({ product: bare }).html).toContain(
      'aria-label="KOD-2"'
    );
    for (const count of [0, 501, 1.5])
      expect(refusal(() => items.itemLabel({ product, count }))).toMatchObject({
        code: "INVALID",
        fields: [{ field: "count" }],
      });
    const turkish = t.product("ÇAMURLUK").productId;
    expect(refusal(() => items.itemLabel({ product: turkish }))).toMatchObject({
      code: "INVALID",
      details: { reason: "labelCode" },
    });
  });

  it("makes both labels in every size, titled with the program's word", () => {
    const product = t.product("AMR-1").productId;
    const items = open({ term: STOCK_TERMS.part });
    items.settings({ product, shelf: "B-12" });
    for (const size of ITEM_LABEL_SIZES) {
      const label = items.itemLabel({ product, size });
      expect(`${label.widthMm}x${label.heightMm}`).toBe(size);
      expect(label.html).toContain("<title>Parça etiketi</title>");
    }
    for (const size of SHELF_LABEL_SIZES) {
      const label = items.shelfLabel({ product, size });
      expect(`${label.widthMm}x${label.heightMm}`).toBe(size);
      expect(label.html).toContain("<title>Raf etiketi</title>");
      expect(label.html).toContain(">B-12</h1>");
    }
    const wrong = "50x31" as "40x30";
    for (const act of [
      () => items.itemLabel({ product, size: wrong }),
      () => items.shelfLabel({ product, size: wrong }),
    ])
      expect(refusal(act)).toMatchObject({
        code: "INVALID",
        details: { reason: "labelSize" },
        fields: [{ field: "size" }],
      });
  });

  it("prints a long code whole, and refuses the size its bars cannot be read on", () => {
    const product = t.product("FREN-BALATA-ON-0986494524").productId;
    const items = open();
    items.settings({ product, shelf: "DEPO-12-04" });
    for (const size of ["60x40", "100x50"] as const)
      expect(items.shelfLabel({ product, size }).html).toContain(
        ">DEPO-12-04</h1>"
      );
    for (const act of [
      () => items.shelfLabel({ product, size: "40x30" }),
      () => items.itemLabel({ product, size: "40x30" }),
    ])
      expect(refusal(act)).toMatchObject({
        code: "INVALID",
        details: { reason: "labelTooNarrow" },
        message:
          "Kod bu ölçüye okunur biçimde sığmıyor; daha geniş bir etiket seçin ya da kodu kısaltın.",
        fields: [{ field: "size" }],
      });
  });

  it("offers the sizes barcode makes", () => {
    expectTypeOf<ItemLabelSize>().toEqualTypeOf<PartLabelSize>();
    expectTypeOf<ShelfLabelSize>().toEqualTypeOf<BarcodeShelfLabelSize>();
  });

  it("lays out the shelf label (100×50) with its place, group and count", () => {
    const groupId = t.card.groups.save({
      id: null,
      name: "Filtreler",
      parentId: null,
    } as never);
    const first = t.product("F1", { groupId }).productId;
    const second = t.product("F2").productId;
    const items = open();
    expect(refusal(() => items.shelfLabel({ product: first }))).toMatchObject({
      code: "WRONG_STATUS",
      details: { reason: "shelfMissing" },
      message: "Ürünün raf yeri yok; önce Stok ayarları'ndan raf yerini yazın.",
    });
    items.settings({ product: second, shelf: "A-03-2" });
    const plain = items.shelfLabel({ product: second });
    expect(plain).toMatchObject({
      title: "Raf etiketi",
      widthMm: 100,
      heightMm: 50,
    });
    expect(plain.html).toContain("A bloğu · 3. raf · 2. göz");
    expect(plain.html).toContain("1 ürün");
    items.settings({ product: first, shelf: "A-03-2" });
    const label = open({ term: STOCK_TERMS.part }).shelfLabel({
      product: first,
    });
    expect(labels(label.html)).toHaveLength(1);
    expect(label.html).toContain("Filtreler · 2 parça");
    expect(label.html).toContain('aria-label="A-03-2"');
    items.settings({ product: first, shelf: "Vitrin" });
    expect(items.shelfLabel({ product: first }).html).not.toContain("bloğu");
  });
});

describe("stockItem: the list's stock column", () => {
  it("sums the real warehouses, as productRecord's onHand", () => {
    const items = open();
    const depot = t.warehouse("DEP");
    const a = t.product("A").productId;
    const b = t.product("B").productId;
    items.enter({ product: a, quantity: units(2) });
    items.enter({ product: a, quantity: units(3), warehouse: depot });
    expect(items.onHand([a, b, "yok"])).toEqual(
      new Map([
        [a, units(5)],
        [b, 0],
      ])
    );
    const record = productRecord(t.data, t.card, { onHand: items.onHand });
    expect(record.get(a)).toMatchObject({ on_hand: units(5) });
  });
});
