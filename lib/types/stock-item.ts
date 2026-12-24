import type {
  ITEM_LABEL_SIZES,
  SHELF_LABEL_SIZES,
} from "../constants/stock.constants";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import type {
  AccountId,
  ProductId,
  ProductKind,
  TrackingKind,
  VariantId,
} from "@handijitcom/domain-product";

import type {
  LocationId,
  LotId,
  MovementId,
  SerialId,
  WarehouseId,
} from "./ids";
import type { LotStatus, MovementKind, MovementSource } from "./model";

/** What a card's page shows of it and its stock (`stockItem().view`). */
type StockItemView = {
  id: ProductId;
  version: number;
  variantId: VariantId;
  code: string;
  name: string;
  brand: string | null;
  kind: ProductKind;
  /** The base unit's symbol ("adet"). */
  unit: string;
  tracksStock: boolean;
  tracking: TrackingKind;
  /** The ISO 4217 code of the two prices; costs are in TRY. */
  currency: string;
  salePrice: Price4 | null;
  purchasePrice: Price4 | null;
  /** Whether the card's two prices are with their VAT. */
  priceIncludesVat: boolean;
  /** The weighted average cost now, without VAT; 0 before the first costed inflow. */
  averageCost: Price4;
  /** The VAT a sale of it takes today: its own rate, else its group's, else the company's. */
  vatRate: number;
  barcode: string | null;
  /** Its shelf in the main warehouse. */
  shelf: { id: LocationId; code: string } | null;
  /** How many cards share that shelf (a shelf label prints it). */
  shelfItems: number;
  /** The critical level of the main warehouse. */
  critical: Qty4 | null;
  supplier: { id: AccountId; name: string } | null;
  stock: {
    onHand: Qty4;
    reserved: Qty4;
    /** Ordered and not received yet; null when the engine keeps no orders. */
    onOrder: Qty4 | null;
    available: Qty4;
  };
  /** What is on hand in every real warehouse is below the critical level. */
  belowCritical: boolean;
  /** On hand per warehouse and shelf, the real warehouses only. */
  locations: { warehouse: string; shelf: string | null; onHand: Qty4 }[];
  /** On hand per lot, the first to expire first; empty for a card without lots. */
  lots: {
    id: LotId;
    lotNo: string;
    expiresOn: string | null;
    status: LotStatus;
    onHand: Qty4;
  }[];
};

/** The document a movement came from, as the engine names and opens it. */
type StockDocument = { readonly label: string };

/** A movement whose document is asked for (`documentOf`). */
type StockDocumentQuery = {
  readonly movementId: MovementId;
  readonly source: MovementSource;
  readonly sourceLineId: string | null;
};

/** One movement of a card, newest first. */
type StockItemMovement<Document extends StockDocument = StockDocument> = {
  id: MovementId;
  date: string;
  kind: MovementKind;
  direction: 1 | -1;
  quantity: Qty4;
  warehouse: string;
  shelf: string | null;
  lotNo: string | null;
  serialNo: string | null;
  note: string | null;
  document: Document | null;
};

/** A page of a card's movements and how many there are in all. */
type StockItemMovementPage<Document extends StockDocument = StockDocument> = {
  total: number;
  rows: StockItemMovement<Document>[];
};

/** Which movements to read: `limit` 1 to 500, default 200. */
type StockItemMovementQuery = {
  product: ProductId;
  /** Only this serial number's movements: where one piece has been. */
  serial?: SerialId;
  offset?: number;
  limit?: number;
};

/** A card's stock settings in the main warehouse; what is left out stays. */
type StockItemSettingsInput = {
  product: ProductId;
  /** A shelf by its code, made when it is new; null or empty for none. */
  shelf?: string | null;
  critical?: Qty4 | null;
  supplier?: AccountId | null;
};

/** Stock entered by hand: opening stock, goods found or bought at the counter. */
type StockItemEntryInput = {
  product: ProductId;
  quantity: Qty4;
  /** A shelf by its code, made when it is new; left out, the card's own. */
  shelf?: string;
  note?: string;
  /** Default the main warehouse. */
  warehouse?: WarehouseId;
  /**
   * Who enters it, so `reverse(source)` can take it back (an import's opening stock); a person's
   * entry has none.
   */
  source?: MovementSource;
};

/** The size of an item label, "40x30" is 40 × 30 mm. */
type ItemLabelSize = (typeof ITEM_LABEL_SIZES)[number];

/** The size of a shelf label. */
type ShelfLabelSize = (typeof SHELF_LABEL_SIZES)[number];

/** A label document as the preview prints it. */
type StockLabel = {
  readonly title: string;
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** One line of goods received. */
type GoodsLineInput = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  quantity: Qty4;
  /** In the base unit, without VAT; it moves the average cost. */
  unitCost?: Price4 | null;
  /** The document line a later return finds the movement by. */
  sourceLineId?: string | null;
  /** Default the variant's shelf in the warehouse; null for none. */
  locationId?: LocationId | null;
  /** A serial number per unit, for a serial-tracked card. */
  serials?: readonly string[];
  lot?: string;
  expiresOn?: string | null;
};

/** Goods received under one document. */
type GoodsReceiptInput = {
  source: MovementSource;
  /** The document's day; default the company's today. */
  date?: string;
  lines: readonly GoodsLineInput[];
};

/** What a receipt wrote. */
type GoodsReceipt = {
  movementIds: MovementId[];
  /** Each variant and warehouse that got stock, once, in the lines' order. */
  received: { variantId: VariantId; warehouseId: WarehouseId }[];
};

export type {
  GoodsLineInput,
  GoodsReceipt,
  GoodsReceiptInput,
  ItemLabelSize,
  ShelfLabelSize,
  StockDocument,
  StockDocumentQuery,
  StockItemEntryInput,
  StockItemMovement,
  StockItemMovementPage,
  StockItemMovementQuery,
  StockItemSettingsInput,
  StockItemView,
  StockLabel,
};
