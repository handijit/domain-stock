import { ProgramRefusalError } from "@handijitcom/app-kit";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import { vi } from "vitest";

import type {
  StockItemMovement,
  StockItemView,
  StockLabel,
} from "../../lib/index";
import type { StockItemApi } from "../../lib/react";

type Doc = { label: string; id: string };

const qty = (n: number): Qty4 => Math.round(n * 10_000) as Qty4;

/** A stocked card with a shelf, a critical level and a supplier. */
const itemOf = (patch: Partial<StockItemView> = {}): StockItemView => ({
  id: "p1",
  version: 1,
  variantId: "v1",
  code: "FLT-1",
  name: "Yağ filtresi",
  brand: "Bosch",
  kind: "stock",
  unit: "adet",
  tracksStock: true,
  tracking: "none",
  currency: "TRY",
  salePrice: 6_000_000 as Price4,
  purchasePrice: 4_000_000 as Price4,
  priceIncludesVat: true,
  averageCost: 3_905_000 as Price4,
  vatRate: 2000,
  barcode: "8690000000017",
  shelf: { id: "l1", code: "A-01" },
  shelfItems: 1,
  critical: qty(3),
  supplier: { id: "s1", name: "Yedek Parça A" },
  stock: {
    onHand: qty(2),
    reserved: qty(1),
    onOrder: qty(5),
    available: qty(1),
  },
  belowCritical: true,
  locations: [
    { warehouse: "Ana depo", shelf: "A-01", onHand: qty(1.5) },
    { warehouse: "Ana depo", shelf: null, onHand: qty(0.5) },
  ],
  lots: [],
  ...patch,
});

const movementOf = (
  id: string,
  patch: Partial<StockItemMovement<Doc>> = {}
): StockItemMovement<Doc> => ({
  id,
  date: "2026-11-10",
  kind: "receipt",
  direction: 1,
  quantity: qty(2),
  warehouse: "Ana depo",
  shelf: "A-01",
  lotNo: null,
  serialNo: null,
  note: null,
  document: { label: "Mal kabul MKB-1", id: "d1" },
  ...patch,
});

const LABEL: StockLabel = {
  title: "Ürün etiketi",
  html: "<html></html>",
  widthMm: 50,
  heightMm: 30,
};

/** Every channel of the card, answering `item` and `movements`. */
const apiOf = (
  item: StockItemView = itemOf(),
  movements: StockItemMovement<Doc>[] = [movementOf("m1")],
  total = movements.length
) => ({
  view: vi.fn<StockItemApi<Doc>["view"]>(() => Promise.resolve(item)),
  movements: vi.fn<StockItemApi<Doc>["movements"]>(() =>
    Promise.resolve({ total, rows: movements })
  ),
  enter: vi.fn<StockItemApi["enter"]>(() => Promise.resolve("m2")),
  settings: vi.fn<StockItemApi["settings"]>(() => Promise.resolve(null)),
  suppliers: vi.fn<NonNullable<StockItemApi["suppliers"]>>(() =>
    Promise.resolve([
      { id: "s1", name: "Yedek Parça A" },
      { id: "s2", name: "Filtre Dünyası" },
    ])
  ),
  itemLabel: vi.fn<NonNullable<StockItemApi["itemLabel"]>>(() =>
    Promise.resolve(LABEL)
  ),
  shelfLabel: vi.fn<NonNullable<StockItemApi["shelfLabel"]>>(() =>
    Promise.resolve(LABEL)
  ),
});

const refusalOf = (message: string, field?: string): ProgramRefusalError =>
  new ProgramRefusalError({
    code: "INVALID",
    message,
    fields: field === undefined ? [] : [{ field, message }],
  } as never);

export { apiOf, itemOf, LABEL, movementOf, qty, refusalOf };
export type { Doc };
