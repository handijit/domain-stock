import { uniqueKey } from "@handijitcom/data";
import type { Price4 } from "@handijitcom/decimal";
import type {
  ExpiryKind,
  IssueRule,
  ProductId,
  VariantId,
} from "@handijitcom/domain-product";
import { addDays, daysBetween } from "@handijitcom/date";

import {
  fillText,
  HELD_SERIAL_STATUSES,
  ISSUABLE_LOT_STATUSES,
  LOT_STATUSES,
  SERIAL_STATUSES,
} from "@handijitcom/domain-stock";
import type {
  LocationId,
  Lot,
  LotId,
  LotInput,
  LotRefusal,
  LotStatus,
  Movement,
  Serial,
  SerialId,
  SerialInput,
  SerialStateInput,
  WarehouseId,
} from "@handijitcom/domain-stock";

import type { Internals } from "./context";
import type { Derived } from "./derived";
import { toMovement } from "./ledger";
import type { MovementRow } from "./ledger";

// Lots and serial numbers (1.x `findOrCreateLot`, `quarantineExpired`, the lot rules of an
// issue, and the serial number rules of scenario 4).

type LotRow = {
  id: string;
  version: number;
  product_id: string;
  lot_no: string;
  supplier_lot_no: string;
  produced_on: string | null;
  expires_on: string | null;
  status: LotStatus;
  status_changed_at: string | null;
  first_in: string;
  unit_cost: number;
};

const toLot = (row: LotRow): Lot => ({
  id: row.id,
  version: row.version,
  productId: row.product_id,
  lotNo: row.lot_no,
  supplierLotNo: row.supplier_lot_no,
  producedOn: row.produced_on,
  expiresOn: row.expires_on,
  status: row.status,
  statusChangedAt: row.status_changed_at,
  firstIn: row.first_in,
  unitCost: row.unit_cost as Price4,
});

type SerialRow = {
  id: string;
  version: number;
  variant_id: string;
  serial_no: string;
  second_no: string;
  lot_id: string | null;
  warranty_until: string | null;
  unit_cost: number;
  status: Serial["status"];
  warehouse_id: string | null;
  location_id: string | null;
};

const toSerial = (row: SerialRow): Serial => ({
  id: row.id,
  version: row.version,
  variantId: row.variant_id,
  serialNo: row.serial_no,
  secondNo: row.second_no,
  lotId: row.lot_id,
  warrantyUntil: row.warranty_until,
  unitCost: row.unit_cost as Price4,
  status: row.status,
  warehouseId: row.warehouse_id,
  locationId: row.location_id,
});

const SERIAL_SELECT = `SELECT s.id, s.version, s.variant_id, s.serial_no, s.second_no, s.lot_id, s.warranty_until, s.unit_cost,
  st.status, st.warehouse_id, st.location_id
  FROM stock_serial s LEFT JOIN stock_serial_state st ON st.serial_id = s.id`;

const ISSUABLE = ISSUABLE_LOT_STATUSES.map((status) => `'${status}'`).join(
  ", "
);
const HELD = HELD_SERIAL_STATUSES.map((status) => `'${status}'`).join(", ");

/** The order a rule takes a product's lots in: by first arrival, or the first to expire first. */
const lotOrder = (rule: IssueRule): string =>
  rule === "fifo"
    ? "t.first_in, t.lot_no"
    : "t.expires_on IS NULL, t.expires_on, t.first_in, t.lot_no";

/** Lots and serial numbers. */
type Lots = {
  readonly lots: {
    readonly get: (id: LotId) => Lot | null;
    readonly find: (productId: ProductId, lotNo: string) => Lot | null;
    readonly list: (productId: ProductId) => Lot[];
    readonly getOrCreate: (input: LotInput) => LotId;
    readonly setStatus: (lotIds: readonly LotId[], status: LotStatus) => number;
    readonly quarantineExpired: (today?: string) => number;
    readonly issuable: (
      lotId: LotId,
      options: {
        expiryKind: ExpiryKind;
        today?: string;
        minExpiresOn?: string | null;
      }
    ) => LotRefusal | null;
    readonly statusWord: (status: LotStatus) => string;
    readonly firstIssuable: (input: {
      variantId: VariantId;
      warehouseId: WarehouseId;
      rule: IssueRule;
      expiryKind: ExpiryKind;
      today?: string;
      minExpiresOn?: string | null;
    }) => Lot | null;
    readonly leavesLater: (rule: IssueRule, lot: Lot, first: Lot) => boolean;
    readonly minExpiresOn: (
      minShelfLifeDays: number | null,
      today?: string
    ) => string | null;
  };
  readonly serials: {
    readonly get: (id: SerialId) => Serial | null;
    readonly find: (variantId: VariantId, serialNo: string) => Serial | null;
    readonly list: (variantId: VariantId) => Serial[];
    readonly inboundProblem: (
      variantId: VariantId,
      serialNo: string
    ) => {
      code: "imei" | "format" | "in_stock" | "elsewhere";
      message: string;
    } | null;
    /**
     * A variant's serial number in stock in a warehouse, by its number (folded as it is kept), or
     * null: what an issue that names the number (a work order's fitted part) passes as
     * `serialId`.
     */
    readonly findInStock: (
      variantId: VariantId,
      warehouseId: WarehouseId,
      serialNo: string
    ) => Serial | null;
    readonly register: (input: SerialInput) => SerialId;
    readonly recordState: (input: SerialStateInput) => void;
    readonly locationOf: (
      serialId: SerialId,
      warehouseId: WarehouseId,
      fallback?: LocationId | null
    ) => LocationId | null;
    readonly history: (serialId: SerialId) => Movement[];
    readonly available: (
      variantId: VariantId,
      warehouseId: WarehouseId
    ) => Serial[];
  };
};

const createLots = (x: Internals, derived: Derived): Lots => {
  const { texts, stores } = x;

  // --------------------------------------------------------------------------- lots ---

  const lotRow = (id: string): LotRow | undefined =>
    x.get<LotRow>(
      "SELECT * FROM stock_lot WHERE id = ? AND deleted_at IS NULL",
      id
    );

  /** One live lot, or null. */
  const getLot = (id: LotId): Lot | null => {
    const row = lotRow(id);
    return row === undefined ? null : toLot(row);
  };

  /** A product's lot by its number (folded), or null. */
  const findLot = (productId: ProductId, lotNo: string): Lot | null => {
    const row = x.get<LotRow>(
      "SELECT * FROM stock_lot WHERE product_id = ? AND lot_key = ? AND deleted_at IS NULL",
      productId,
      uniqueKey(lotNo)
    );
    return row === undefined ? null : toLot(row);
  };

  /** A product's lots, the first to expire first. */
  const listLots = (productId: ProductId): Lot[] =>
    x
      .all<LotRow>(
        `SELECT * FROM stock_lot t WHERE t.product_id = ? AND t.deleted_at IS NULL ORDER BY ${lotOrder("fefo")}, t.id`,
        productId
      )
      .map(toLot);

  /**
   * A product's lot of that number, made when there is none (a receipt, an opening, a count
   * surplus): a new lot is released, arrives now and carries the receipt's unit cost. An existing
   * lot without an expiry date takes the one given.
   */
  const getOrCreate = (input: LotInput): LotId =>
    x.data.transaction(() => {
      const lotNo = input.lotNo.trim();
      if (lotNo === "") x.fail("INVALID", texts.lots.lotNoRequired, "lotNo");
      const existing = x.get<{
        id: string;
        version: number;
        expires_on: string | null;
      }>(
        "SELECT id, version, expires_on FROM stock_lot WHERE product_id = ? AND lot_key = ? AND deleted_at IS NULL",
        input.productId,
        uniqueKey(lotNo)
      );
      if (existing !== undefined) {
        if (
          existing.expires_on === null &&
          input.expiresOn !== undefined &&
          input.expiresOn !== null
        )
          stores.lot.update(existing.id, existing.version, {
            expires_on: input.expiresOn,
          });
        return existing.id as LotId;
      }
      return stores.lot.insert({
        product_id: input.productId,
        lot_no: lotNo,
        lot_key: uniqueKey(lotNo),
        supplier_lot_no: input.supplierLotNo ?? "",
        produced_on: input.producedOn ?? null,
        expires_on: input.expiresOn ?? null,
        status: "released",
        status_changed_at: null,
        first_in: x.data.now(),
        unit_cost: input.unitCost ?? 0,
      }).id as LotId;
    });

  /** Sets lots' state (quarantine, release, block, recall); answers how many changed. */
  const setStatus = (lotIds: readonly LotId[], status: LotStatus): number =>
    x.data.transaction(() => {
      if (!(LOT_STATUSES as readonly string[]).includes(status))
        throw new TypeError(`lots.setStatus: unknown status ${String(status)}`);
      const at = x.data.now();
      const changed: LotId[] = [];
      for (const id of lotIds) {
        const row = lotRow(id);
        if (row === undefined) x.fail("NOT_FOUND", texts.lots.notFound);
        if (row.status === status) continue;
        stores.lot.update(id, row.version, { status, status_changed_at: at });
        changed.push(id);
      }
      if (changed.length > 0)
        x.emit({ type: "stock.lot.status_changed", lotIds: changed, status });
      return changed.length;
    });

  /**
   * Scenario 3: a lot whose use-by date has passed goes to quarantine; no sale, dispatch or
   * transfer takes it under any user, only a scrap or a supplier return. `today` is the company's
   * day. Answers how many lots it quarantined.
   */
  const quarantineExpired = (today: string = x.today()): number =>
    setStatus(
      x
        .all<{ id: string }>(
          `SELECT t.id FROM stock_lot t JOIN product_product p ON p.id = t.product_id
           WHERE t.status IN ('pending', 'released', 'promotion') AND t.expires_on IS NOT NULL AND t.expires_on < ?
             AND p.expiry_kind = 'use_by' AND t.deleted_at IS NULL
           ORDER BY t.expires_on, t.id`,
          today
        )
        .map((row) => row.id),
      "quarantine"
    );

  /**
   * Why a lot cannot leave on a sale, dispatch or transfer (null when it can): its state, a
   * passed use-by date, or a remaining shelf life shorter than the customer's minimum
   * (`minExpiresOn`). A scrap and a supplier return are the ways out for such a lot.
   */
  const issuable = (
    lotId: LotId,
    options: {
      expiryKind: ExpiryKind;
      today?: string;
      minExpiresOn?: string | null;
    }
  ): LotRefusal | null => {
    const row = lotRow(lotId);
    if (row === undefined) x.fail("NOT_FOUND", texts.lots.notFound);
    if (!(ISSUABLE_LOT_STATUSES as readonly string[]).includes(row.status))
      return { reason: "status", status: row.status };
    const today = options.today ?? x.today();
    if (row.expires_on === null || options.expiryKind === "none") return null;
    if (options.expiryKind === "use_by" && row.expires_on < today)
      return { reason: "expired", expiresOn: row.expires_on };
    const min = options.minExpiresOn ?? null;
    if (min !== null && row.expires_on < min)
      return {
        reason: "shelf_life",
        expiresOn: row.expires_on,
        daysLeft: daysBetween(today, row.expires_on),
      };
    return null;
  };

  /** A lot state's word in a refusal ("karantinada"); empty for an issuable state. */
  const statusWord = (status: LotStatus): string =>
    ({
      pending: texts.lots.statusPending,
      blocked: texts.lots.statusBlocked,
      quarantine: texts.lots.statusQuarantine,
      recalled: texts.lots.statusRecalled,
      destroyed: texts.lots.statusDestroyed,
      released: "",
      promotion: "",
    })[status];

  /**
   * The lot a sale without a lot would take first in a warehouse: the rule's order among the
   * issuable lots with stock (never an expired use-by lot or one the customer refuses).
   */
  const firstIssuable = (input: {
    variantId: VariantId;
    warehouseId: WarehouseId;
    rule: IssueRule;
    expiryKind: ExpiryKind;
    today?: string;
    minExpiresOn?: string | null;
  }): Lot | null => {
    const conditions = [
      "b.variant_id = ?",
      "b.warehouse_id = ?",
      "b.quantity > 0",
      "b.lot_key <> ''",
      `t.status IN (${ISSUABLE})`,
    ];
    const params: string[] = [input.variantId, input.warehouseId];
    if (input.expiryKind === "use_by") {
      conditions.push("(t.expires_on IS NULL OR t.expires_on >= ?)");
      params.push(input.today ?? x.today());
    }
    if (
      input.minExpiresOn !== undefined &&
      input.minExpiresOn !== null &&
      input.expiryKind !== "none"
    ) {
      conditions.push("(t.expires_on IS NULL OR t.expires_on >= ?)");
      params.push(input.minExpiresOn);
    }
    const row = x.get<LotRow>(
      `SELECT t.* FROM stock_balance b JOIN stock_lot t ON t.id = b.lot_key
       WHERE ${conditions.join(" AND ")} ORDER BY ${lotOrder(input.rule)}, t.id LIMIT 1`,
      ...params
    );
    return row === undefined ? null : toLot(row);
  };

  /** Whether `lot` leaves after `first` under the rule (a later expiry, or a later arrival). */
  const leavesLater = (rule: IssueRule, lot: Lot, first: Lot): boolean => {
    if (rule === "fifo") return lot.firstIn > first.firstIn;
    if (lot.expiresOn === first.expiresOn) return false;
    if (lot.expiresOn === null) return true;
    if (first.expiresOn === null) return false;
    return lot.expiresOn > first.expiresOn;
  };

  /** The customer's earliest acceptable expiry date: today plus their minimum shelf life. */
  const minExpiresOn = (
    minShelfLifeDays: number | null,
    today: string = x.today()
  ): string | null =>
    minShelfLifeDays === null ? null : addDays(today, minShelfLifeDays);

  // ------------------------------------------------------------------ serial numbers ---

  /** One serial number with where it is, or null. */
  const getSerial = (id: SerialId): Serial | null => {
    const row = x.get<SerialRow>(
      `${SERIAL_SELECT} WHERE s.id = ? AND s.deleted_at IS NULL`,
      id
    );
    return row === undefined ? null : toSerial(row);
  };

  /** A variant's serial number (folded), or null. */
  const findSerial = (
    variantId: VariantId,
    serialNo: string
  ): Serial | null => {
    const row = x.get<SerialRow>(
      `${SERIAL_SELECT} WHERE s.variant_id = ? AND s.serial_key = ? AND s.deleted_at IS NULL`,
      variantId,
      uniqueKey(serialNo.trim())
    );
    return row === undefined ? null : toSerial(row);
  };

  /**
   * Why a serial number cannot come in for a variant (null when it can): it does not fit its
   * product's format (`imei` for an IMEI, `format` for a format a program added), it is already in
   * stock in this variant, or in stock in another variant of the product (a format whose numbers
   * are one device worldwide, such as an IMEI: under any product of that format). Scenario 4: one
   * serial number, one unit.
   */
  const inboundProblem = (
    variantId: VariantId,
    serialNo: string
  ): {
    code: "imei" | "format" | "in_stock" | "elsewhere";
    message: string;
  } | null => {
    const facts = x.variantFacts(variantId);
    if (facts === undefined)
      x.fail("NOT_FOUND", texts.moves.productMissing, "variantId");
    const number = serialNo.trim();
    if (number === "")
      x.fail("INVALID", texts.serials.serialNoRequired, "serialNo");
    const rule = x.serialFormats.get(facts.serialFormat);
    const wrong = rule?.check(number, texts) ?? null;
    if (wrong !== null)
      return {
        code: facts.serialFormat === "imei" ? "imei" : "format",
        message: wrong,
      };
    const own = findSerial(variantId, number);
    if (
      own !== null &&
      own.status !== null &&
      (HELD_SERIAL_STATUSES as readonly string[]).includes(own.status)
    )
      return {
        code: "in_stock",
        message: fillText(texts.serials.inStock, { serial: number }),
      };
    const elsewhere = x.get<{ name: string; label: string }>(
      `SELECT p.name, v.label FROM stock_serial s JOIN stock_serial_state st ON st.serial_id = s.id
         JOIN product_variant v ON v.id = s.variant_id JOIN product_product p ON p.id = v.product_id
       WHERE s.serial_key = ? AND s.variant_id <> ? AND st.status IN (${HELD}) AND s.deleted_at IS NULL
         AND (v.product_id = ? OR (? = 1 AND p.serial_format = ?))
       LIMIT 1`,
      uniqueKey(number),
      variantId,
      facts.productId,
      rule?.uniqueAcrossProducts === true ? 1 : 0,
      facts.serialFormat
    );
    if (elsewhere !== undefined)
      return {
        code: "elsewhere",
        message: fillText(texts.serials.elsewhere, {
          serial: number,
          product: `${elsewhere.name}${elsewhere.label === "" ? "" : ` ${elsewhere.label}`}`,
        }),
      };
    return null;
  };

  /**
   * A variant's serial number, registered when it has none of that number (a receipt): the
   * receipt's unit cost and lot go with a new one. Where it is follows its movements.
   */
  const register = (input: SerialInput): SerialId =>
    x.data.transaction(() => {
      const serialNo = input.serialNo.trim();
      if (serialNo === "")
        x.fail("INVALID", texts.serials.serialNoRequired, "serialNo");
      const existing = findSerial(input.variantId, serialNo);
      if (existing !== null) return existing.id;
      return stores.serial.insert({
        variant_id: input.variantId,
        serial_no: serialNo,
        serial_key: uniqueKey(serialNo),
        second_no: input.secondNo ?? "",
        lot_id: input.lotId ?? null,
        warranty_until: input.warrantyUntil ?? null,
        unit_cost: input.unitCost ?? 0,
      }).id as SerialId;
    });

  /**
   * Records a state the ledger alone does not tell (a serial lost on the way though its goods
   * went to the scrap warehouse, one consumed in custody): it holds until the serial moves again.
   */
  const recordState = (input: SerialStateInput): void =>
    x.data.transaction(() => {
      if (!(SERIAL_STATUSES as readonly string[]).includes(input.status))
        throw new TypeError(
          `serials.recordState: unknown status ${String(input.status)}`
        );
      if (getSerial(input.serialId) === null)
        x.fail("NOT_FOUND", texts.serials.notFound);
      stores.serialEvent.insert({
        serial_id: input.serialId,
        status: input.status,
        warehouse_id: input.warehouseId ?? null,
        location_id: input.locationId ?? null,
        note: input.note ?? "",
      });
      derived.settleSerial(input.serialId);
      x.emit({ type: "stock.serial.state_recorded", serialId: input.serialId });
    });

  /**
   * The location a serial number's own movements leave it on in a warehouse (null for none);
   * `fallback` when they leave it nowhere there.
   */
  const locationOf = (
    serialId: SerialId,
    warehouseId: WarehouseId,
    fallback: LocationId | null = null
  ): LocationId | null => {
    const row = x.get<{ location_id: string | null }>(
      `SELECT location_id FROM stock_movement WHERE serial_id = ? AND warehouse_id = ?
       GROUP BY COALESCE(location_id, '') HAVING SUM(direction * quantity) > 0
       ORDER BY COALESCE(location_id, '') LIMIT 1`,
      serialId,
      warehouseId
    );
    return row === undefined ? fallback : row.location_id;
  };

  /** A serial number's movements, in ledger order. */
  const history = (serialId: SerialId): Movement[] =>
    x
      .all<MovementRow>(
        "SELECT * FROM stock_movement WHERE serial_id = ? ORDER BY created_at, id",
        serialId
      )
      .map(toMovement);

  /** The serial numbers of a variant in stock in a warehouse, by number. */
  const available = (
    variantId: VariantId,
    warehouseId: WarehouseId
  ): Serial[] =>
    x
      .all<SerialRow>(
        `${SERIAL_SELECT} WHERE s.variant_id = ? AND st.warehouse_id = ? AND st.status = 'in_stock' AND s.deleted_at IS NULL
         ORDER BY s.serial_key, s.id`,
        variantId,
        warehouseId
      )
      .map(toSerial);

  const findInStock = (
    variantId: VariantId,
    warehouseId: WarehouseId,
    serialNo: string
  ): Serial | null => {
    const row = x.get<SerialRow>(
      `${SERIAL_SELECT} WHERE s.variant_id = ? AND s.serial_key = ? AND st.warehouse_id = ? AND st.status = 'in_stock'
         AND s.deleted_at IS NULL`,
      variantId,
      uniqueKey(String(serialNo).trim()),
      warehouseId
    );
    return row === undefined ? null : toSerial(row);
  };

  /** Every serial number of a variant, by number. */
  const listSerials = (variantId: VariantId): Serial[] =>
    x
      .all<SerialRow>(
        `${SERIAL_SELECT} WHERE s.variant_id = ? AND s.deleted_at IS NULL ORDER BY s.serial_key, s.id`,
        variantId
      )
      .map(toSerial);

  return {
    lots: {
      get: getLot,
      find: findLot,
      list: listLots,
      getOrCreate,
      setStatus,
      quarantineExpired,
      issuable,
      statusWord,
      firstIssuable,
      leavesLater,
      minExpiresOn,
    },
    serials: {
      get: getSerial,
      find: findSerial,
      list: listSerials,
      inboundProblem,
      findInStock,
      register,
      recordState,
      locationOf,
      history,
      available,
    },
  };
};

export { createLots, lotOrder };
export type { Lots };
