import type { Price4, Qty4 } from "@handijitcom/decimal";
import type {
  AccountId,
  GroupId,
  IssueRule,
  ProductId,
  ProductUnitId,
  VariantId,
} from "@handijitcom/domain-product";

import type {
  LocationId,
  LotId,
  MovementId,
  ReasonId,
  SerialId,
  WarehouseId,
} from "./ids";
import type {
  LocationKind,
  LotStatus,
  MovementKind,
  MovementSource,
  ReasonScope,
  SerialStatus,
  Status,
  WarehouseKind,
} from "./model";

/** A warehouse to add (`id: null`) or change. A virtual warehouse cannot be changed. */
type WarehouseInput = {
  id: WarehouseId | null;
  /** The version read (the optimistic lock); the stored one when left out. */
  version?: number;
  code: string;
  name: string;
  kind?: Exclude<WarehouseKind, "virtual">;
  isAddressed?: boolean;
  /** In another building, kept on another computer; left out keeps what is stored. */
  isRemote?: boolean;
  address?: string;
  status?: Status;
};

/** A location to add (`id: null`) or change. */
type LocationInput = {
  id: LocationId | null;
  version?: number;
  warehouseId: WarehouseId;
  code: string;
  zone?: string;
  kind?: LocationKind;
  pickOrder?: number;
  status?: Status;
  parentId?: LocationId | null;
};

/** A run of locations made at once: `A-01` … `A-12`, with levels `A-01-1` … when asked. */
type LocationRangeInput = {
  warehouseId: WarehouseId;
  prefix: string;
  from: number;
  to: number;
  /** 0 for none. */
  levels: number;
  kind: LocationKind;
};

/** A variant's settings in a warehouse; what is left out is cleared. */
type ItemPolicyInput = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  minQty?: Qty4 | null;
  maxQty?: Qty4 | null;
  orderMultiple?: Qty4 | null;
  leadDays?: number | null;
  supplierId?: AccountId | null;
  defaultLocationId?: LocationId | null;
};

/** A lot found by its number, or made when the product has none of that number yet. */
type LotInput = {
  productId: ProductId;
  lotNo: string;
  expiresOn?: string | null;
  unitCost?: Price4;
  supplierLotNo?: string;
  producedOn?: string | null;
};

/** A serial number found in its variant, or registered. */
type SerialInput = {
  variantId: VariantId;
  serialNo: string;
  lotId?: LotId | null;
  unitCost?: Price4;
  secondNo?: string;
  warrantyUntil?: string | null;
};

/** A state of a serial number the ledger does not tell (lost on the way, consumed in custody). */
type SerialStateInput = {
  serialId: SerialId;
  status: SerialStatus;
  warehouseId?: WarehouseId | null;
  locationId?: LocationId | null;
  note?: string;
};

/** A reason to add (`id: null`) or change. */
type ReasonInput = {
  id: ReasonId | null;
  version?: number;
  scope: ReasonScope;
  name: string;
  isActive?: boolean;
};

/** One movement to write (stock extraction §5.2). */
type MovementInput = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  locationId?: LocationId | null;
  lotId?: LotId | null;
  serialId?: SerialId | null;
  direction: 1 | -1;
  /** In the product's base unit, above zero. */
  quantity: Qty4;
  /** What was entered, in `productUnitId`'s unit; default `quantity`. */
  enteredQuantity?: Qty4;
  productUnitId?: ProductUnitId | null;
  /** A costed inbound movement's own cost; ignored by every other movement (it takes the average). */
  unitCost?: Price4 | null;
  kind: MovementKind;
  sourceLineId?: string | null;
  reasonId?: ReasonId | null;
  isManual?: boolean;
  reversesId?: MovementId | null;
  /** The warehouse the goods left, for a custody consumption (the daily consumption column). */
  attributedWarehouseId?: WarehouseId | null;
  /** The business moment; default now. */
  occurredAt?: string;
  /** The business day (a document's date); default the company's day of `occurredAt`. */
  date?: string;
  note?: string;
  /** The phone or hand terminal that wrote it (this installation's device number). */
  deviceId?: number | null;
};

/** Options of `post`. */
type PostOptions = {
  /**
   * Under the `warn` policy: the user confirmed going below zero. Lots, serial numbers and the
   * `forbid` policy never go below zero.
   */
  allowNegative?: boolean;
};

/** How a source is taken back (`reverse`). */
type ReverseOptions = PostOptions & {
  /**
   * Refuses (`BLOCKED`, `details.reason` `"superseded"`) when the same card has a newer standing
   * movement of the same source type in the same warehouse: a count taken back under a later
   * count would leave a stock nobody counted.
   */
  onlyLatest?: boolean;
};

/** What a source holds of a variant in a warehouse; 0 holds nothing. */
type ReserveInput = {
  source: MovementSource;
  variantId: VariantId;
  warehouseId: WarehouseId;
  quantity: Qty4;
};

/** A move from one location to another inside one warehouse (put-away, re-slotting). */
type LocationMoveInput = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  /** Null: the stock on no location. */
  fromLocationId: LocationId | null;
  toLocationId: LocationId | null;
  quantity: Qty4;
  lotNo?: string | null;
  serialNo?: string | null;
  note?: string;
};

/** Where an outbound quantity should come from (`allocate`). */
type AllocateInput = {
  variantId: VariantId;
  warehouseId: WarehouseId;
  quantity: Qty4;
  /** The location the line names: only that one; null or left out, any (default first). */
  locationId?: LocationId | null;
  /** The lot the line names. */
  lotId?: LotId | null;
  /** The issue rule; default the product's. */
  rule?: IssueRule;
  /** The customer's earliest acceptable expiry date (their minimum shelf life). */
  minExpiresOn?: string | null;
  /** Never from a return, quarantine or receiving location (a sale, a transfer). */
  sellableOnly?: boolean;
  /** A return to the supplier: quarantine and return locations first, any lot but a destroyed one. */
  returning?: boolean;
  /** What earlier lines of the same document took, by `allocationKey`; updated. */
  taken?: Map<string, number>;
  /** The company's day (use-by lots that expired before it are never taken); default today. */
  today?: string;
};

/** The groupings of the stock status list. */
type StatusGroupBy =
  "variant" | "warehouse" | "location" | "lot" | "location_lot";
/** The filters of the stock status list. */
type StatusFilter = "all" | "in_stock" | "negative" | "zero" | "critical";
/** The orders of the stock status list. */
type StatusSort = "name" | "code" | "quantity" | "value" | "expiry";

/** Where the next page of a keyset list starts: the last row's sort key. */
type Cursor = readonly (string | number)[];

/** The stock status list (stock extraction §9: keyset, no OFFSET). */
type StatusQueryInput = {
  warehouseId?: WarehouseId | null;
  /** A search's products (`@handijitcom/domain-product`'s `search.products`); null for all. */
  productIds?: readonly ProductId[] | null;
  /** A product group and everything under it. */
  groupId?: GroupId | null;
  filter?: StatusFilter;
  groupBy?: StatusGroupBy;
  sort?: StatusSort;
  direction?: "asc" | "desc";
  limit?: number;
  after?: Cursor | null;
};

/** The movement list, newest first. */
type MovementQueryInput = {
  variantId?: VariantId | null;
  productId?: ProductId | null;
  warehouseId?: WarehouseId | null;
  kind?: MovementKind | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
  after?: Cursor | null;
};

export type {
  AllocateInput,
  Cursor,
  ItemPolicyInput,
  LocationInput,
  LocationMoveInput,
  LocationRangeInput,
  LotInput,
  LotStatus,
  MovementInput,
  MovementQueryInput,
  PostOptions,
  ReverseOptions,
  ReasonInput,
  ReserveInput,
  SerialInput,
  SerialStateInput,
  StatusFilter,
  StatusGroupBy,
  StatusQueryInput,
  StatusSort,
  WarehouseInput,
};
