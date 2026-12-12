import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isStockError, SEED_REASONS, VIRTUAL_WAREHOUSES } from "../../lib";
import type { StockError } from "../../lib";
import {
  createStockService,
  SEED_IDS,
  virtualWarehouseId,
} from "../../lib/sqlite";
import { openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// Warehouses, locations, item policies and reasons (1.x catalog.service's warehouse, shelf and
// reason parts; tests/unit/engine/catalog.test.ts and catalog-remove.test.ts at this level).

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

describe("warehouses", () => {
  it("ships the four virtual warehouses with fixed ids", () => {
    const all = t.stock.warehouses.list({ includeVirtual: true });
    expect(all.map((row) => [row.code, row.virtualKind])).toEqual(
      VIRTUAL_WAREHOUSES.map((row) => [row.code, row.kind])
    );
    expect(all.map((row) => row.id)).toEqual(SEED_IDS.warehouses);
    expect(t.stock.warehouses.virtual("scrap")).toBe(
      virtualWarehouseId("scrap")
    );
    expect(t.stock.warehouses.list()).toEqual([]);
  });

  it("adds, lists and changes a warehouse", () => {
    const b = t.warehouse("B", "Şube");
    const a = t.stock.warehouses.save({
      id: null,
      code: " A ",
      name: "Çarşı",
      kind: "store",
      isAddressed: true,
      isRemote: true,
      address: "İzmir",
    });
    expect(t.stock.warehouses.list().map((row) => row.code)).toEqual([
      "B",
      "A",
    ]);
    expect(t.stock.warehouses.get(a)).toMatchObject({
      code: "A",
      name: "Çarşı",
      kind: "store",
      isAddressed: true,
      isRemote: true,
      address: "İzmir",
      status: "active",
      sort: 1,
      locationCount: 0,
      itemCount: 0,
      value: 0,
    });
    // Left out, "remote" keeps what is stored.
    t.stock.warehouses.save({
      id: a,
      code: "A",
      name: "Çarşı 2",
      status: "passive",
    });
    expect(t.stock.warehouses.get(a)).toMatchObject({
      name: "Çarşı 2",
      isRemote: true,
      kind: "warehouse",
      status: "passive",
      version: 2,
    });
    t.stock.warehouses.save({
      id: a,
      code: "A",
      name: "Çarşı 2",
      isRemote: false,
    });
    expect(t.stock.warehouses.get(a)?.isRemote).toBe(false);
    expect(t.stock.warehouses.countActive()).toBe(2);
    expect(t.stock.warehouses.get(b)?.name).toBe("Şube");
    expect(
      t.stock.warehouses.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff")
    ).toBeNull();
  });

  it("orders warehouses of one sort by name the Turkish way", () => {
    t.db.exec("UPDATE stock_warehouse SET sort = 0");
    t.warehouse("Z", "Çorlu");
    t.warehouse("Y", "Ceyhan");
    t.warehouse("X", "Ceyhan");
    t.db.exec("UPDATE stock_warehouse SET sort = 0");
    expect(t.stock.warehouses.list().map((row) => row.name)).toEqual([
      "Ceyhan",
      "Ceyhan",
      "Çorlu",
    ]);
  });

  it("refuses a code another warehouse holds (in any case), an empty code or name", () => {
    t.warehouse("MRK");
    const taken = refusal(() =>
      t.stock.warehouses.save({ id: null, code: "mrk", name: "x" })
    );
    expect(taken).toMatchObject({
      code: "INVALID",
      message: "Bu depo kodu kullanılıyor. Başka bir kod yazın.",
      fields: [{ field: "code" }],
    });
    expect(
      refusal(() => t.stock.warehouses.save({ id: null, code: "", name: "" }))
        .fields
    ).toEqual([
      { field: "code", message: "Depo kodunu yazın." },
      { field: "name", message: "Deponun adını yazın." },
    ]);
    expect(() =>
      t.stock.warehouses.save({
        id: null,
        code: "Q",
        name: "q",
        kind: "virtual" as never,
      })
    ).toThrow(TypeError);
    expect(() =>
      t.stock.warehouses.save({
        id: null,
        code: "Q",
        name: "q",
        status: "gone" as never,
      })
    ).toThrow(TypeError);
  });

  it("never changes a virtual warehouse, nor one that is gone", () => {
    expect(
      refusal(() =>
        t.stock.warehouses.save({
          id: virtualWarehouseId("transit"),
          code: "Y",
          name: "Y",
        })
      ).message
    ).toBe("Sistem depoları değiştirilemez.");
    expect(
      refusal(() =>
        t.stock.warehouses.save({
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
          code: "Y",
          name: "Y",
        })
      ).code
    ).toBe("NOT_FOUND");
  });

  it("removes a warehouse nothing moved in, and refuses the others", () => {
    const empty = t.warehouse("BOS");
    t.stock.warehouses.remove(empty);
    expect(t.stock.warehouses.get(empty)).toBeNull();
    // Its code is free again.
    t.warehouse("BOS");
    expect(refusal(() => t.stock.warehouses.remove(empty)).code).toBe(
      "NOT_FOUND"
    );
    expect(
      refusal(() => t.stock.warehouses.remove(virtualWarehouseId("scrap")))
    ).toMatchObject({
      code: "CONFLICT",
      message:
        "Hareketi, belgesi ya da sayımı olan depo silinemez; pasif yapın.",
    });
    const used = t.warehouse("DOLU");
    const { variantId } = t.product("X");
    t.move({ variantId, warehouseId: used });
    expect(refusal(() => t.stock.warehouses.remove(used)).code).toBe(
      "CONFLICT"
    );
    const held = t.warehouse("REZ");
    t.stock.reserve({
      source: { type: "test.line", id: "0193a3c4-7e21-7a3b-9c4d-00000000aaaa" },
      variantId,
      warehouseId: held,
      quantity: units(1),
    });
    expect(refusal(() => t.stock.warehouses.remove(held)).code).toBe(
      "CONFLICT"
    );
  });

  it("lets the engine refuse a warehouse its documents name", () => {
    const refusing = createStockService(t.data, {
      onEvent: (event) => {
        if (event.type === "stock.warehouse.removing")
          event.refuse("Belgesi olan depo silinemez; pasif yapın.");
      },
    });
    const id = t.warehouse("BLG");
    expect(refusal(() => refusing.warehouses.remove(id))).toMatchObject({
      code: "CONFLICT",
      message: "Belgesi olan depo silinemez; pasif yapın.",
      fields: [{ field: "id" }],
    });
    expect(t.stock.warehouses.get(id)).not.toBeNull();
  });
});

describe("locations", () => {
  it("adds, lists in picking order and changes a location", () => {
    const main = t.warehouse("MRK");
    const b = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "B-01",
      pickOrder: 2,
    });
    const a = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "A-01",
      zone: "A",
      kind: "reserve",
      pickOrder: 1,
    });
    const child = t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "A-01-1",
      parentId: a,
    });
    expect(t.stock.locations.list(main).map((row) => row.code)).toEqual([
      "A-01-1",
      "A-01",
      "B-01",
    ]);
    expect(t.stock.locations.get(a)).toMatchObject({
      warehouseId: main,
      zone: "A",
      kind: "reserve",
      pickOrder: 1,
      status: "active",
      parentId: null,
      itemCount: 0,
    });
    expect(t.stock.locations.get(child)?.parentId).toBe(a);
    t.stock.locations.save({
      id: b,
      warehouseId: main,
      code: "B-02",
      status: "passive",
      kind: "return",
    });
    expect(t.stock.locations.get(b)).toMatchObject({
      code: "B-02",
      status: "passive",
      kind: "return",
      version: 2,
    });
    expect(t.stock.warehouses.get(main)?.locationCount).toBe(3);
    expect(
      t.stock.locations.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff")
    ).toBeNull();
  });

  it("refuses a code the warehouse has, an empty one, a parent elsewhere, a virtual warehouse", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const a = t.location(main, "A-01");
    const foreign = t.location(other, "A-01");
    expect(refusal(() => t.location(main, "a-01"))).toMatchObject({
      message: "Bu raf kodu bu depoda var. Başka bir kod yazın.",
      fields: [{ field: "code" }],
    });
    expect(refusal(() => t.location(main, " ")).message).toBe(
      "Raf kodunu yazın."
    );
    expect(
      refusal(() =>
        t.stock.locations.save({
          id: null,
          warehouseId: main,
          code: "X",
          parentId: foreign,
        })
      ).fields
    ).toEqual([
      { field: "parentId", message: "Üst raf bu depoda bulunamadı." },
    ]);
    expect(
      refusal(() =>
        t.stock.locations.save({
          id: a,
          warehouseId: main,
          code: "A-01",
          parentId: a,
        })
      ).code
    ).toBe("INVALID");
    expect(
      refusal(() => t.location(virtualWarehouseId("transit"), "T-1")).message
    ).toBe("Sanal depolarda raf olmaz.");
    expect(
      refusal(() => t.location("0193a3c4-7e21-7a3b-9c4d-0000000000ff", "T-1"))
        .code
    ).toBe("NOT_FOUND");
    expect(
      refusal(() =>
        t.stock.locations.save({
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
          warehouseId: main,
          code: "Q",
        })
      ).code
    ).toBe("NOT_FOUND");
    expect(() =>
      t.stock.locations.save({
        id: null,
        warehouseId: main,
        code: "Q",
        kind: "roof" as never,
      })
    ).toThrow(TypeError);
    expect(() =>
      t.stock.locations.save({
        id: null,
        warehouseId: main,
        code: "Q",
        status: "gone" as never,
      })
    ).toThrow(TypeError);
  });

  it("makes a run of locations at once, skipping the codes the warehouse has", () => {
    const main = t.warehouse("MRK");
    t.location(main, "A-02");
    expect(
      t.stock.locations.createRange({
        warehouseId: main,
        prefix: "A",
        from: 3,
        to: 1,
        levels: 0,
        kind: "pick",
      })
    ).toBe(2);
    expect(
      t.stock.locations
        .list(main)
        .map((row) => [row.code, row.pickOrder, row.zone])
    ).toEqual([
      ["A-02", 0, ""],
      ["A-01", 1, "A"],
      ["A-03", 3, "A"],
    ]);
    expect(t.stock.warehouses.get(main)?.isAddressed).toBe(true);
    expect(
      t.stock.locations.createRange({
        warehouseId: main,
        prefix: "R",
        from: 9,
        to: 10,
        levels: 2,
        kind: "reserve",
      })
    ).toBe(4);
    expect(
      t.stock.locations
        .list(main)
        .slice(3)
        .map((row) => row.code)
    ).toEqual(["R-09-1", "R-09-2", "R-10-1", "R-10-2"]);
    // Nothing new: the warehouse stays as it is.
    const version = t.stock.warehouses.get(main)?.version;
    expect(
      t.stock.locations.createRange({
        warehouseId: main,
        prefix: "A",
        from: 1,
        to: 1,
        levels: 0,
        kind: "pick",
      })
    ).toBe(0);
    expect(t.stock.warehouses.get(main)?.version).toBe(version);
  });

  it("refuses a run it cannot make", () => {
    const main = t.warehouse("MRK");
    const range = {
      warehouseId: main,
      prefix: "A",
      from: 1,
      to: 2,
      levels: 0,
      kind: "pick" as const,
    };
    expect(
      refusal(() => t.stock.locations.createRange({ ...range, prefix: " " }))
        .fields
    ).toEqual([{ field: "prefix", message: "Raf kodlarının önekini yazın." }]);
    expect(
      refusal(() => t.stock.locations.createRange({ ...range, from: 0 }))
        .fields[0]?.field
    ).toBe("from");
    expect(
      refusal(() => t.stock.locations.createRange({ ...range, to: 1000 }))
        .fields[0]?.field
    ).toBe("to");
    expect(
      refusal(() => t.stock.locations.createRange({ ...range, levels: 21 }))
        .message
    ).toBe("Kat sayısı 0 ile 20 arasında olmalı.");
    expect(
      refusal(() => t.stock.locations.createRange({ ...range, levels: 1.5 }))
        .code
    ).toBe("INVALID");
    expect(() =>
      t.stock.locations.createRange({ ...range, kind: "roof" as never })
    ).toThrow(TypeError);
  });

  it("removes a location nothing moved on, and refuses the others", () => {
    const main = t.warehouse("MRK");
    const empty = t.location(main, "BOS");
    const policyOwner = t.product("P");
    t.stock.policies.save({
      variantId: policyOwner.variantId,
      warehouseId: main,
      defaultLocationId: empty,
      minQty: units(1),
    });
    t.stock.locations.remove(empty);
    expect(t.stock.locations.get(empty)).toBeNull();
    // A default location that goes is a default no more.
    expect(t.stock.policies.get(policyOwner.variantId, main)).toMatchObject({
      defaultLocationId: null,
      minQty: units(1),
    });
    expect(refusal(() => t.stock.locations.remove(empty)).code).toBe(
      "NOT_FOUND"
    );
    const used = t.location(main, "DOLU");
    const { variantId } = t.product("X");
    t.move({ variantId, warehouseId: main, locationId: used });
    expect(refusal(() => t.stock.locations.remove(used))).toMatchObject({
      code: "CONFLICT",
      message: "Hareketi ya da belgesi olan raf silinemez; pasif yapın.",
    });
    const parent = t.location(main, "UST");
    t.stock.locations.save({
      id: null,
      warehouseId: main,
      code: "ALT",
      parentId: parent,
    });
    expect(refusal(() => t.stock.locations.remove(parent)).code).toBe(
      "CONFLICT"
    );
    const refusing = createStockService(t.data, {
      onEvent: (event) => {
        if (event.type === "stock.location.removing")
          event.refuse("Açık sayımda.", "code");
      },
    });
    const counted = t.location(main, "SAY");
    expect(refusal(() => refusing.locations.remove(counted))).toMatchObject({
      code: "CONFLICT",
      fields: [{ field: "code", message: "Açık sayımda." }],
    });
  });
});

describe("item policies", () => {
  it("keeps a variant's settings per warehouse and its default location", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const a = t.location(main, "A-01");
    const { variantId } = t.product("X");
    expect(t.stock.policies.defaultLocation(variantId, main)).toBeNull();
    const supplier = "0193a3c4-7e21-7a3b-9c4d-0000000000aa";
    const saved = t.stock.policies.save({
      variantId,
      warehouseId: main,
      minQty: units(5),
      maxQty: units(50),
      orderMultiple: units(12),
      leadDays: 3,
      supplierId: supplier,
      defaultLocationId: a,
    });
    expect(saved).toMatchObject({
      variantId,
      warehouseId: main,
      minQty: units(5),
      maxQty: units(50),
      orderMultiple: units(12),
      leadDays: 3,
      supplierId: supplier,
      defaultLocationId: a,
      version: 1,
    });
    expect(t.stock.policies.defaultLocation(variantId, main)).toBe(a);
    t.stock.policies.save({ variantId, warehouseId: other, minQty: units(1) });
    expect(
      t.stock.policies.list(variantId).map((row) => row.warehouseId)
    ).toEqual([main, other]);
    expect(
      t.stock.policies.save({ variantId, warehouseId: main, minQty: units(6) })
    ).toMatchObject({
      minQty: units(6),
      maxQty: null,
      defaultLocationId: null,
      version: 2,
    });
    // Every setting empty: the row goes.
    expect(t.stock.policies.save({ variantId, warehouseId: main })).toBeNull();
    expect(t.stock.policies.get(variantId, main)).toBeNull();
    expect(t.stock.policies.save({ variantId, warehouseId: main })).toBeNull();
  });

  it("refuses a minimum above the maximum and a default location of another warehouse", () => {
    const main = t.warehouse("MRK");
    const other = t.warehouse("DGR");
    const foreign = t.location(other, "X-01");
    const { variantId } = t.product("X");
    expect(
      refusal(() =>
        t.stock.policies.save({
          variantId,
          warehouseId: main,
          minQty: units(5),
          maxQty: units(4),
        })
      ).fields
    ).toEqual([
      {
        field: "minQty",
        message: "En az miktar en çok miktardan büyük olamaz.",
      },
    ]);
    expect(
      refusal(() =>
        t.stock.policies.save({
          variantId,
          warehouseId: main,
          defaultLocationId: foreign,
        })
      ).fields[0]?.field
    ).toBe("defaultLocationId");
  });
});

describe("reasons", () => {
  it("ships the 1.x reasons with fixed ids, by scope and name", () => {
    const all = t.stock.reasons.list();
    expect(all).toHaveLength(SEED_REASONS.length);
    expect(new Set(all.map((row) => row.id))).toEqual(
      new Set(SEED_IDS.reasons)
    );
    expect(t.stock.reasons.list("count").map((row) => row.name)).toEqual([
      "Hatalı mal kabul",
      "Hatalı sevk",
      "Hırsızlık",
      "Kayıp",
      "Kayıt dışı giriş",
      "Sayım hatası",
    ]);
    expect(all[0]?.scope).toBe("adjustment");
  });

  it("adds and changes a reason; a name is unique in its scope", () => {
    const id = t.stock.reasons.save({
      id: null,
      scope: "scrap",
      name: "Islandı",
    });
    expect(t.stock.reasons.get(id)).toMatchObject({
      scope: "scrap",
      name: "Islandı",
      isActive: true,
    });
    t.stock.reasons.save({
      id,
      scope: "scrap",
      name: "Islandı",
      isActive: false,
    });
    expect(t.stock.reasons.get(id)).toMatchObject({
      isActive: false,
      version: 2,
    });
    expect(
      refusal(() =>
        t.stock.reasons.save({ id: null, scope: "scrap", name: "ıslandı" })
      ).message
    ).toBe("Bu kapsamda aynı adla bir neden var.");
    // Another scope may use it.
    t.stock.reasons.save({ id: null, scope: "return", name: "Islandı" });
    expect(
      refusal(() =>
        t.stock.reasons.save({ id: null, scope: "scrap", name: "" })
      ).message
    ).toBe("Nedenin adını yazın.");
    expect(
      refusal(() =>
        t.stock.reasons.save({
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
          scope: "scrap",
          name: "x",
        })
      ).code
    ).toBe("NOT_FOUND");
    expect(() =>
      t.stock.reasons.save({ id: null, scope: "gift" as never, name: "x" })
    ).toThrow(TypeError);
    expect(
      t.stock.reasons.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff")
    ).toBeNull();
  });
});
