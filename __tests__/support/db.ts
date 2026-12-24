import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import { asPrice4, asQty4 } from "@handijitcom/decimal";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import type {
  ProductInput,
  VariantId,
  ProductId,
} from "@handijitcom/domain-product";
import {
  createProductService,
  migrateProductSchema,
  systemUnitId,
} from "@handijitcom/domain-product/sqlite";
import type {
  ProductService,
  ProductServiceOptions,
} from "@handijitcom/domain-product/sqlite";
import { productInput } from "@handijitcom/domain-product/testing";

import type {
  LocationId,
  LocationKind,
  MovementInput,
  NegativeStockPolicy,
  StockEvent,
  WarehouseId,
} from "../../lib";
import { createStockService, migrateStockSchema } from "../../lib/sqlite";
import type {
  StockService,
  StockServiceOptions,
  SubjectMover,
} from "../../lib/sqlite";

/** 10 November 2026, 12:00 in Istanbul (the 1.x engine fixture's start). */
const NOW = Date.UTC(2026, 10, 10, 9, 0, 0);
const DAY = 86_400_000;

/** A fresh database with data's, the card's and the ledger's tables. */
const openDb = (path = ":memory:"): DatabaseSync => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  return db;
};

/** Shorthands for the scaled types in tests: whole units and lira. */
const q = asQty4;
const p = asPrice4;
/** `n` base units as `Qty4`. */
const units = (n: number): Qty4 => asQty4(Math.round(n * 10_000));
/** `n` lira as `Price4`. */
const lira = (n: number): Price4 => asPrice4(Math.round(n * 10_000));

type TestStock = {
  db: DatabaseSync;
  data: DataContext;
  card: ProductService & SubjectMover;
  stock: StockService & SubjectMover;
  events: StockEvent[];
  /** The policy the service reads. */
  setPolicy: (policy: NegativeStockPolicy) => void;
  /** Moves the clock. */
  advance: (milliseconds: number) => void;
  warehouse: (code: string, name?: string) => WarehouseId;
  location: (
    warehouseId: WarehouseId,
    code: string,
    kind?: LocationKind
  ) => LocationId;
  product: (
    code: string,
    options?: Partial<Omit<ProductInput, "code">> & { barcode?: string }
  ) => { productId: ProductId; variantId: VariantId };
  /** Posts one movement with the test's defaults (no source). */
  move: (
    input: Partial<MovementInput> &
      Pick<MovementInput, "variantId" | "warehouseId">
  ) => string;
  /** On hand of a variant in a warehouse (every location and lot). */
  onHand: (variantId: string, warehouseId: string) => number;
  close: () => void;
};

/**
 * The ledger beside the card over a fresh database: the clock at `NOW` and one millisecond
 * later at each read, a user `u1`, the card's events answered by the ledger.
 */
const openStock = (
  options: Omit<StockServiceOptions, "negativeStock" | "onEvent"> = {},
  {
    path,
    db: given,
    start = NOW,
    card: cardOptions = {},
  }: {
    path?: string;
    db?: DatabaseSync;
    start?: number;
    card?: Partial<Omit<ProductServiceOptions, "onEvent">>;
  } = {}
): TestStock => {
  const db = given ?? openDb(path);
  let time = start;
  let policy: NegativeStockPolicy = "forbid";
  const data = createDataContext(db, {
    now: () => (time += 1),
    actor: () => "u1",
  });
  const events: StockEvent[] = [];
  let stock: (StockService & SubjectMover) | null = null;
  const card = createProductService(data, {
    companyRate: () => 2000 as never,
    ...cardOptions,
    onEvent: (event) => stock?.onProductEvent(event),
  });
  stock = createStockService(data, {
    timeZone: "Europe/Istanbul",
    ...options,
    negativeStock: () => policy,
    onEvent: (event) => {
      events.push(event);
    },
  });
  const service = stock;
  return {
    db,
    data,
    card,
    stock: service,
    events,
    setPolicy: (next) => {
      policy = next;
    },
    advance: (milliseconds) => {
      time += milliseconds;
    },
    warehouse: (code, name = code) =>
      service.warehouses.save({ id: null, code, name }),
    location: (warehouseId, code, kind = "pick") =>
      service.locations.save({ id: null, warehouseId, code, kind }),
    product: (code, options = {}) => {
      const productId = card.products.save(productInput(code, options));
      const variantId = card.products.get(productId)?.variants[0]?.id as string;
      return { productId, variantId };
    },
    move: (input) =>
      service.post(null, [
        {
          direction: 1,
          quantity: units(1),
          kind: "receipt",
          ...input,
        } as MovementInput,
      ])[0] as string,
    onHand: (variantId, warehouseId) =>
      (
        db
          .prepare(
            "SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_balance WHERE variant_id = ? AND warehouse_id = ?"
          )
          .get(variantId, warehouseId) as { q: number }
      ).q,
    close: () => db.close(),
  };
};

/** The shipped unit of a symbol. */
const unit = (symbol: string) => systemUnitId(symbol);

export { DAY, lira, NOW, openDb, openStock, p, q, unit, units };
export type { TestStock };
