import { virtualWarehouseId } from "../../lib/sqlite";
import { lira, units } from "./db";
import type { TestStock } from "./db";

/**
 * A small business on the ledger (the shape of 1.x's sample data): three warehouses with
 * locations of every kind, plain, lot and serial items in two groups, receipts at different
 * costs, sales, a transfer on its way, custody, scrap, a reservation, minimums and an item that
 * never moved.
 */
const sampleBusiness = (t: TestStock) => {
  const main = t.warehouse("MRK", "Merkez");
  const shop = t.warehouse("SUBE", "Şube");
  const spare = t.warehouse("YDK", "Yedek");
  const pick = t.location(main, "A-01");
  const reserve = t.location(main, "R-01", "reserve");
  const quarantine = t.location(main, "Q-01", "quarantine");
  const back = t.location(shop, "S-01", "return");
  const office = t.card.groups.save({ id: null, parentId: null, name: "Ofis" });
  const pens = t.card.groups.save({
    id: null,
    parentId: office,
    name: "Kalem",
  });
  const food = t.card.groups.save({ id: null, parentId: null, name: "Gıda" });
  const pen = t.product("KLM", { name: "Kalem", groupId: pens });
  const paper = t.product("KGT", { name: "Kağıt", groupId: office });
  const milk = t.product("SUT", {
    name: "Süt",
    groupId: food,
    tracking: "lot",
    expiryKind: "use_by",
  });
  const phone = t.product("TEL", { name: "Telefon", tracking: "serial" });
  const idle = t.product("BOS", { name: "Boş" });
  const doc = (n: number) => ({
    type: "sales.document",
    id: `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`,
  });
  t.stock.post(doc(1), [
    {
      variantId: pen.variantId,
      warehouseId: main,
      locationId: pick,
      direction: 1,
      quantity: units(40),
      unitCost: lira(2.5),
      kind: "receipt",
    },
    {
      variantId: pen.variantId,
      warehouseId: main,
      locationId: reserve,
      direction: 1,
      quantity: units(60),
      unitCost: lira(3),
      kind: "receipt",
    },
    {
      variantId: paper.variantId,
      warehouseId: main,
      direction: 1,
      quantity: units(10),
      unitCost: lira(120),
      kind: "opening",
    },
    {
      variantId: paper.variantId,
      warehouseId: shop,
      locationId: back,
      direction: 1,
      quantity: units(2),
      unitCost: lira(100),
      kind: "receipt",
    },
  ]);
  const lots = (["L1", "L2", "L3"] as const).map((lotNo, index) =>
    t.stock.lots.getOrCreate({
      productId: milk.productId,
      lotNo,
      expiresOn: ["2026-11-20", null, "2027-01-10"][index] ?? null,
    })
  );
  t.stock.post(doc(2), [
    {
      variantId: milk.variantId,
      warehouseId: main,
      locationId: pick,
      lotId: lots[0],
      direction: 1,
      quantity: units(12),
      unitCost: lira(30),
      kind: "receipt",
    },
    {
      variantId: milk.variantId,
      warehouseId: main,
      locationId: quarantine,
      lotId: lots[1],
      direction: 1,
      quantity: units(3),
      unitCost: lira(28),
      kind: "receipt",
    },
    {
      variantId: milk.variantId,
      warehouseId: shop,
      lotId: lots[2],
      direction: 1,
      quantity: units(6),
      unitCost: lira(31),
      kind: "receipt",
    },
  ]);
  const serials = ["35000000000001", "35000000000002", "35000000000003"].map(
    (serialNo) =>
      t.stock.serials.register({
        variantId: phone.variantId,
        serialNo,
        unitCost: lira(9000),
      })
  );
  t.stock.post(
    doc(3),
    serials.map((serialId) => ({
      variantId: phone.variantId,
      warehouseId: main,
      locationId: pick,
      serialId,
      direction: 1 as const,
      quantity: units(1),
      unitCost: lira(9000),
      kind: "receipt" as const,
    }))
  );
  t.stock.post(doc(4), [
    {
      variantId: pen.variantId,
      warehouseId: main,
      locationId: pick,
      direction: -1,
      quantity: units(15),
      kind: "issue",
    },
    {
      variantId: milk.variantId,
      warehouseId: main,
      locationId: pick,
      lotId: lots[0],
      direction: -1,
      quantity: units(5),
      kind: "issue",
    },
    {
      variantId: phone.variantId,
      warehouseId: main,
      locationId: pick,
      serialId: serials[0],
      direction: -1,
      quantity: units(1),
      kind: "issue",
    },
  ]);
  const transit = virtualWarehouseId("transit");
  const custody = virtualWarehouseId("custody");
  const scrap = virtualWarehouseId("scrap");
  const line = "0193a3c4-7e21-7a3b-9c4d-0000000011e1";
  t.stock.post(doc(5), [
    {
      variantId: paper.variantId,
      warehouseId: main,
      direction: -1,
      quantity: units(4),
      kind: "transfer_out",
      sourceLineId: line,
    },
    {
      variantId: paper.variantId,
      warehouseId: transit,
      direction: 1,
      quantity: units(4),
      kind: "transfer_in",
      sourceLineId: line,
    },
  ]);
  t.stock.post(doc(6), [
    {
      variantId: pen.variantId,
      warehouseId: main,
      locationId: reserve,
      direction: -1,
      quantity: units(10),
      kind: "custody_out",
    },
    {
      variantId: pen.variantId,
      warehouseId: custody,
      direction: 1,
      quantity: units(10),
      kind: "custody_out",
    },
  ]);
  t.stock.post(doc(6), [
    {
      variantId: pen.variantId,
      warehouseId: custody,
      direction: -1,
      quantity: units(4),
      kind: "consumption",
      attributedWarehouseId: main,
    },
  ]);
  t.stock.post(doc(7), [
    {
      variantId: paper.variantId,
      warehouseId: main,
      direction: -1,
      quantity: units(1),
      kind: "scrap",
    },
    {
      variantId: paper.variantId,
      warehouseId: scrap,
      direction: 1,
      quantity: units(1),
      kind: "scrap",
    },
  ]);
  t.stock.reserve({
    source: {
      type: "sales.mp_order_line",
      id: "0193a3c4-7e21-7a3b-9c4d-00000000aaaa",
    },
    variantId: pen.variantId,
    warehouseId: main,
    quantity: units(5),
  });
  t.stock.policies.save({
    variantId: pen.variantId,
    warehouseId: main,
    minQty: units(100),
  });
  t.stock.policies.save({
    variantId: paper.variantId,
    warehouseId: spare,
    minQty: units(5),
  });
  t.stock.policies.save({
    variantId: milk.variantId,
    warehouseId: shop,
    minQty: units(1),
  });
  t.stock.reverse(doc(4));
  t.stock.post(doc(8), [
    {
      variantId: pen.variantId,
      warehouseId: main,
      locationId: pick,
      direction: -1,
      quantity: units(5),
      kind: "issue",
    },
  ]);
  return {
    main,
    shop,
    spare,
    pick,
    reserve,
    quarantine,
    back,
    pen,
    paper,
    milk,
    phone,
    idle,
    lots,
    serials,
    office,
    pens,
    food,
  };
};

export { sampleBusiness };
