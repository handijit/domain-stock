import type { Kurus, Price4, Qty4 } from "@handijitcom/decimal";
import type {
  AccountId,
  ProductId,
  ProductUnitId,
  TrackingKind,
  VariantId,
} from "@handijitcom/domain-product";

import type {
  LOCATION_KINDS,
  LOT_STATUSES,
  MOVEMENT_KINDS,
  NEGATIVE_STOCK_POLICIES,
  REASON_SCOPES,
  SERIAL_STATUSES,
  STATUSES,
  VIRTUAL_KINDS,
  WAREHOUSE_KINDS,
} from "../constants/stock.constants";
import type { StockTexts } from "../constants/texts.constants";
import type {
  ItemPolicyId,
  LocationId,
  LotId,
  MovementId,
  ReasonId,
  ReservationId,
  SerialId,
  WarehouseId,
} from "./ids";

type WarehouseKind = (typeof WAREHOUSE_KINDS)[number];
type VirtualKind = (typeof VIRTUAL_KINDS)[number];
type LocationKind = (typeof LOCATION_KINDS)[number];
type LotStatus = (typeof LOT_STATUSES)[number];
type SerialStatus = (typeof SERIAL_STATUSES)[number];
type ReasonScope = (typeof REASON_SCOPES)[number];
/** A movement kind the ledger ships (`MOVEMENT_KINDS`). */
type BuiltinMovementKind = (typeof MOVEMENT_KINDS)[number];
/** A movement kind: a shipped one, or one a program added with `movementKinds`. */
type MovementKind = BuiltinMovementKind | (string & Record<never, never>);
/**
 * What a movement kind a program adds is (`createStockService`'s `movementKinds`): whether an
 * inbound movement of it brings a cost of its own and so moves the average cost, and, when it
 * always goes one way, that direction (a reversal goes the other way). A costed kind never goes
 * out only: an outbound movement leaves at the average.
 */
type MovementKindRule = {
  readonly costed: boolean;
  readonly direction?: 1 | -1;
};
/**
 * A serial number format a product can name (`createStockService`'s `serialFormats`; `imei` is
 * shipped as `SERIAL_FORMAT_RULES.imei`): a number coming in is checked against it, and a format
 * whose numbers are one device worldwide (an IMEI, a chassis number) refuses a number in stock
 * under any product of that format, not only under the same product. A format no rule names
 * (`free`, or a name only the card knows) takes any number.
 */
type SerialFormatRule = {
  /** Why a serial number does not fit (the sentence the user reads), or null when it does. */
  readonly check: (value: string, texts: StockTexts) => string | null;
  /** Whether a number in stock under one product of this format is refused under another. */
  readonly uniqueAcrossProducts: boolean;
  /**
   * The refusal when a product is turned to this format while a serial number in stock does not
   * fit (`problem` is what `check` said). Default: `texts.products.formatInStock`.
   */
  readonly inStock?: (
    serial: string,
    problem: string,
    texts: StockTexts
  ) => string;
};
type NegativeStockPolicy = (typeof NEGATIVE_STOCK_POLICIES)[number];
type Status = (typeof STATUSES)[number];

/** Who wrote a group of movements: a document, an order line, a count (`type` is `<short name>.<entity>`, data contract §2). */
type MovementSource = { readonly type: string; readonly id: string };

/** A warehouse with what the warehouse list shows of it. */
type Warehouse = {
  id: WarehouseId;
  version: number;
  code: string;
  name: string;
  kind: WarehouseKind;
  virtualKind: VirtualKind | null;
  isAddressed: boolean;
  isRemote: boolean;
  address: string;
  status: Status;
  sort: number;
  /** Its locations. */
  locationCount: number;
  /** The variants with stock other than zero there. */
  itemCount: number;
  /** The stock's value at each variant's average cost. */
  value: Kurus;
};

/** A location (shelf) of a warehouse. */
type Location = {
  id: LocationId;
  version: number;
  warehouseId: WarehouseId;
  code: string;
  zone: string;
  kind: LocationKind;
  pickOrder: number;
  status: Status;
  parentId: LocationId | null;
  /** The variants with stock other than zero on it. */
  itemCount: number;
};

/** A variant's settings in one warehouse: the reorder figures and its default location. */
type ItemPolicy = {
  id: ItemPolicyId;
  version: number;
  variantId: VariantId;
  warehouseId: WarehouseId;
  minQty: Qty4 | null;
  maxQty: Qty4 | null;
  orderMultiple: Qty4 | null;
  leadDays: number | null;
  supplierId: AccountId | null;
  defaultLocationId: LocationId | null;
};

/** A lot of a product. */
type Lot = {
  id: LotId;
  version: number;
  productId: ProductId;
  lotNo: string;
  supplierLotNo: string;
  producedOn: string | null;
  expiresOn: string | null;
  status: LotStatus;
  statusChangedAt: string | null;
  /** When the lot first came in (FIFO's order). */
  firstIn: string;
  unitCost: Price4;
};

/** A serial number with where its ledger leaves it. */
type Serial = {
  id: SerialId;
  version: number;
  variantId: VariantId;
  serialNo: string;
  secondNo: string;
  lotId: LotId | null;
  warrantyUntil: string | null;
  unitCost: Price4;
  /** Null for a serial number registered but never moved. */
  status: SerialStatus | null;
  warehouseId: WarehouseId | null;
  locationId: LocationId | null;
};

/** A reason, shipped or the user's. */
type Reason = {
  id: ReasonId;
  version: number;
  scope: ReasonScope;
  name: string;
  isActive: boolean;
};

/** One line of the ledger. */
type Movement = {
  id: MovementId;
  createdAt: string;
  occurredAt: string;
  date: string;
  variantId: VariantId;
  warehouseId: WarehouseId;
  locationId: LocationId | null;
  lotId: LotId | null;
  serialId: SerialId | null;
  direction: 1 | -1;
  quantity: Qty4;
  enteredQuantity: Qty4;
  productUnitId: ProductUnitId | null;
  unitCost: Price4;
  avgCostAfter: Price4;
  kind: MovementKind;
  source: MovementSource | null;
  sourceLineId: string | null;
  reasonId: ReasonId | null;
  isManual: boolean;
  reversesId: MovementId | null;
  attributedWarehouseId: WarehouseId | null;
  note: string;
  createdBy: string | null;
  deviceId: number | null;
};

/** What a source holds of a variant in a warehouse. */
type Reservation = {
  id: ReservationId;
  version: number;
  source: MovementSource;
  variantId: VariantId;
  warehouseId: WarehouseId;
  quantity: Qty4;
  releasedAt: string | null;
};

/**
 * A key (variant, warehouse, location, lot), or a warehouse's total of a variant (location and
 * lot null), that a write would take below zero, with what is there now.
 */
type Shortage = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  productName: string;
  tracking: TrackingKind;
  warehouseName: string;
  locationCode: string | null;
  lotNo: string | null;
  lotId: LotId | null;
  /** The earliest source line of the key (a document line), when the source names one. */
  sourceLineId: string | null;
  /** What would be there after the write. */
  after: Qty4;
  /** What is there now. */
  quantity: Qty4;
};

/** A serial number a reversal would put in two places at once or take from where it is not. */
type SerialConflict = {
  serialId: SerialId;
  serialNo: string;
  productName: string;
  sourceLineId: string | null;
};

/** One part of an allocation: a location and a lot, and how much of the quantity it gives. */
type AllocationPart = {
  locationId: LocationId | null;
  lotId: LotId | null;
  quantity: Qty4;
};

/** Where an outbound quantity comes from (`allocate`). */
type Allocation = {
  parts: AllocationPart[];
  /** What the stock could not give; the caller decides (refuse, or take it below zero). */
  missing: Qty4;
  /** What the candidates hold, less what earlier lines took. */
  onHand: Qty4;
};

/** Why a lot cannot leave on a sale, dispatch or transfer. */
type LotRefusal =
  | { reason: "status"; status: LotStatus }
  | { reason: "expired"; expiresOn: string }
  | { reason: "shelf_life"; expiresOn: string; daysLeft: number };

/** What `verify` found. */
type VerifyResult = {
  /** The balance rows checked. */
  checkedRows: number;
  /** Derived rows that differ from what the ledger gives. */
  differences: number;
  /** Whether a repair rebuilt them. */
  rebuilt: boolean;
};

export type {
  Allocation,
  AllocationPart,
  BuiltinMovementKind,
  ItemPolicy,
  Location,
  LocationKind,
  Lot,
  LotRefusal,
  LotStatus,
  Movement,
  MovementKind,
  MovementKindRule,
  MovementSource,
  NegativeStockPolicy,
  Reason,
  ReasonScope,
  Reservation,
  Serial,
  SerialConflict,
  SerialFormatRule,
  SerialStatus,
  Shortage,
  Status,
  VerifyResult,
  VirtualKind,
  Warehouse,
  WarehouseKind,
};
