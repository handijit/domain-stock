import { isCalendarDate, isInstant } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { toDecimalText } from "@handijitcom/decimal";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import type { TrackingKind, VariantId } from "@handijitcom/domain-product";

import {
  averageIn,
  averageOut,
  fillText,
  ONE_UNIT,
  StockError,
  UNSELLABLE_LOCATION_KINDS,
} from "@handijitcom/domain-stock";
import type {
  LocationId,
  Movement,
  MovementId,
  MovementInput,
  MovementKind,
  MovementSource,
  PostOptions,
  ReverseOptions,
  Reservation,
  ReserveInput,
  SerialConflict,
  Shortage,
  WarehouseId,
} from "@handijitcom/domain-stock";

import type { Internals } from "./context";
import type { Derived } from "./derived";

/**
 * A balance row (alias `b`, its location joined as `l`) whose stock can be sold: not on a return,
 * quarantine or receiving location (1.x `SELLABLE_SHELF_SQL`). The ledger's `sellable`, the
 * allocation of sales, transfers and custody slips, and the marketplace's stock push read it.
 */
const SELLABLE_LOCATION_SQL = `(b.location_key = '' OR l.kind IS NULL OR l.kind NOT IN (${UNSELLABLE_LOCATION_KINDS.map((kind) => `'${kind}'`).join(", ")}))`;

/** A movement as the table keeps it. */
type MovementRow = {
  id: string;
  created_at: string;
  occurred_at: string;
  date: string;
  variant_id: string;
  warehouse_id: string;
  location_id: string | null;
  lot_id: string | null;
  serial_id: string | null;
  direction: 1 | -1;
  quantity: number;
  entered_quantity: number;
  product_unit_id: string | null;
  unit_cost: number;
  avg_cost_after: number;
  kind: MovementKind;
  source_type: string | null;
  source_id: string | null;
  source_line_id: string | null;
  reason_id: string | null;
  is_manual: number;
  reverses_id: string | null;
  attributed_warehouse_id: string | null;
  note: string;
  created_by: string | null;
  device_id: number | null;
};

const toMovement = (row: MovementRow): Movement => ({
  id: row.id,
  createdAt: row.created_at,
  occurredAt: row.occurred_at,
  date: row.date,
  variantId: row.variant_id,
  warehouseId: row.warehouse_id,
  locationId: row.location_id,
  lotId: row.lot_id,
  serialId: row.serial_id,
  direction: row.direction,
  quantity: row.quantity as Qty4,
  enteredQuantity: row.entered_quantity as Qty4,
  productUnitId: row.product_unit_id,
  unitCost: row.unit_cost as Price4,
  avgCostAfter: row.avg_cost_after as Price4,
  kind: row.kind,
  source:
    row.source_type === null
      ? null
      : { type: row.source_type, id: row.source_id as string },
  sourceLineId: row.source_line_id,
  reasonId: row.reason_id,
  isManual: row.is_manual === 1,
  reversesId: row.reverses_id,
  attributedWarehouseId: row.attributed_warehouse_id,
  note: row.note,
  createdBy: row.created_by,
  deviceId: row.device_id,
});

/** A shortage row as the queries give it. */
type ShortageRow = {
  variant_id: string;
  warehouse_id: string;
  name: string;
  tracking: TrackingKind;
  warehouse_name: string;
  location_code: string | null;
  lot_no: string | null;
  lot_id: string | null;
  source_line_id: string | null;
  after: number;
  quantity: number;
};

const toShortage = (row: ShortageRow): Shortage => ({
  variantId: row.variant_id,
  warehouseId: row.warehouse_id,
  productName: row.name,
  tracking: row.tracking,
  warehouseName: row.warehouse_name,
  locationCode: row.location_code,
  lotNo: row.lot_no,
  lotId: row.lot_id === "" ? null : row.lot_id,
  sourceLineId: row.source_line_id,
  after: row.after as Qty4,
  quantity: row.quantity as Qty4,
});

/** A key's net change, a warehouse total's or a serial number's. */
type Change = {
  variantId: string;
  warehouseId: string;
  locationKey: string;
  lotKey: string;
  delta: number;
};

const UNSELLABLE: ReadonlySet<string> = new Set(UNSELLABLE_LOCATION_KINDS);

/**
 * The only door to the stock: a movement is written and every figure it changes (balance,
 * summaries, average cost, day, serial number) is updated in the same transaction, so the
 * ledger and its sums never disagree. Movements are never changed or removed; a mistake is
 * undone by a reversing movement.
 */
/** The ledger's operations. */
type Ledger = {
  readonly post: (
    source: MovementSource | null,
    inputs: readonly MovementInput[],
    options?: PostOptions
  ) => MovementId[];
  readonly reverse: (
    source: MovementSource,
    options?: ReverseOptions
  ) => MovementId[];
  /** Whether `reverse(source, { onlyLatest: true })` would refuse for a newer movement. */
  readonly isSuperseded: (source: MovementSource) => boolean;
  readonly reversalShortages: (source: MovementSource) => Shortage[];
  readonly reversalSerialConflicts: (
    source: MovementSource
  ) => SerialConflict[];
  readonly available: (
    variantId: VariantId,
    warehouseId: WarehouseId,
    options?: { lotId?: string | null; locationId?: LocationId | null }
  ) => Qty4;
  readonly sellable: (variantId: VariantId, warehouseId: WarehouseId) => Qty4;
  readonly unsellableLocation: (
    locationId: LocationId | null
  ) => { code: string } | null;
  readonly onHand: (variantId: VariantId) => Qty4;
  readonly averageCost: (variantId: VariantId) => Price4;
  readonly reserve: (input: ReserveInput) => void;
  readonly release: (source: MovementSource) => boolean;
  readonly reservation: (source: MovementSource) => Reservation | null;
  readonly reservations: (
    variantId: VariantId,
    warehouseId?: WarehouseId | null
  ) => Reservation[];
  readonly movement: (id: MovementId) => Movement | null;
  readonly movementsOf: (source: MovementSource) => Movement[];
};

const createLedger = (x: Internals, derived: Derived): Ledger => {
  const { texts } = x;

  /** What a variant holds outside the scrap warehouse (the average's pool). */
  const onHand = (variantId: VariantId): Qty4 =>
    (
      x.get<{ q: number }>(
        `SELECT COALESCE(SUM(b.quantity), 0) AS q FROM stock_balance b
         JOIN stock_warehouse w ON w.id = b.warehouse_id
         WHERE b.variant_id = ? AND (w.virtual_kind IS NULL OR w.virtual_kind <> 'scrap')`,
        variantId
      ) as { q: number }
    ).q as Qty4;

  /** A variant's weighted average cost now. */
  const averageCost = (variantId: VariantId): Price4 =>
    derived.averageCost(variantId);

  /**
   * Refuses a location of another warehouse, a lot of another product and a serial number of
   * another variant (or none of them at all): a movement keeps the key it names.
   */
  const belongs = (input: MovementInput, productId: string): void => {
    const locationId = input.locationId ?? null;
    if (
      locationId !== null &&
      x.get<{ warehouse_id: string }>(
        "SELECT warehouse_id FROM stock_location WHERE id = ?",
        locationId
      )?.warehouse_id !== input.warehouseId
    )
      x.fail("INVALID", texts.locations.notInWarehouse, "locationId");
    const lotId = input.lotId ?? null;
    if (
      lotId !== null &&
      x.get<{ product_id: string }>(
        "SELECT product_id FROM stock_lot WHERE id = ?",
        lotId
      )?.product_id !== productId
    )
      x.fail("INVALID", texts.lots.notFound, "lotId");
    const serialId = input.serialId ?? null;
    if (
      serialId !== null &&
      x.get<{ variant_id: string }>(
        "SELECT variant_id FROM stock_serial WHERE id = ?",
        serialId
      )?.variant_id !== input.variantId
    )
      x.fail("INVALID", texts.serials.notFound, "serialId");
  };

  /** Writes one movement and its sums; answers the stored row. */
  const writeOne = (
    input: MovementInput,
    source: MovementSource | null,
    internal: {
      averageAfter?: Price4;
      reversedCost?: Price4;
      /** A reversal `reverse` writes: the kind of the movement it undoes, the other way. */
      reversal?: true;
    } = {}
  ): MovementRow => {
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0)
      throw new TypeError(
        `post: a movement needs a positive quantity, got ${String(input.quantity)}`
      );
    if (input.direction !== 1 && input.direction !== -1)
      throw new TypeError(
        `post: direction is 1 or -1, got ${String(input.direction)}`
      );
    // The table keeps scaled integers and the contract's time texts (data contract §4, §5).
    for (const [name, value] of [
      ["enteredQuantity", input.enteredQuantity],
      ["unitCost", input.unitCost],
    ] as const)
      if (value !== undefined && value !== null && !Number.isSafeInteger(value))
        throw new TypeError(
          `post: ${name} is a whole scaled number, got ${String(value)}`
        );
    if (input.occurredAt !== undefined && !isInstant(input.occurredAt))
      throw new TypeError(
        `post: occurredAt is an ISO 8601 UTC instant, got ${JSON.stringify(input.occurredAt)}`
      );
    if (input.date !== undefined && !isCalendarDate(input.date))
      throw new TypeError(
        `post: date is a calendar day (YYYY-MM-DD), got ${JSON.stringify(input.date)}`
      );
    // The table holds any kind; the service takes only the ones it knows (the shipped sixteen and
    // the program's `movementKinds`). A reversal is the kind of the movement it undoes, even one
    // the program no longer adds, the other way.
    const rule = x.movementKinds.get(input.kind);
    const reversal = internal.reversal === true;
    if (rule === undefined && !reversal)
      throw new TypeError(`post: unknown movement kind ${String(input.kind)}`);
    if (
      rule?.direction !== undefined &&
      !reversal &&
      input.direction !== rule.direction
    )
      throw new TypeError(
        `post: a ${input.kind} movement goes ${String(rule.direction)}, got ${String(input.direction)}`
      );
    const facts = x.variantFacts(input.variantId);
    if (facts === undefined)
      x.fail("NOT_FOUND", texts.moves.productMissing, "variantId");
    // A card that keeps no stock (a service, or goods the program does not count: the card's
    // `trackStock`) moves nothing; a reversal still undoes what was written before.
    if (!facts.trackStock && !reversal)
      x.fail(
        "INVALID",
        facts.kind === "service"
          ? texts.moves.service
          : facts.kind === "labor"
            ? texts.moves.labor
            : fillText(texts.ledger.untracked, { name: facts.name }),
        "variantId"
      );
    // A serial-tracked item moves by its serial numbers, a lot-tracked one by its lots; a
    // reversal copies the movement it undoes.
    if (
      !reversal &&
      facts.tracking === "serial" &&
      (input.serialId ?? null) === null
    )
      x.fail("INVALID", texts.ledger.serialRequired, "serialId");
    if (!reversal && facts.tracking === "lot" && (input.lotId ?? null) === null)
      x.fail("INVALID", texts.ledger.lotRequired, "lotId");
    // One serial number is one unit (scenario 4).
    if (
      input.serialId !== undefined &&
      input.serialId !== null &&
      input.quantity !== ONE_UNIT
    )
      x.fail(
        "INVALID",
        fillText(texts.serials.oneUnit, { name: facts.name }),
        "quantity"
      );
    if (!reversal) belongs(input, facts.productId);
    // A fraction left over from before may be evened out: only what leaves one is refused.
    if (
      !reversal &&
      facts.wholeUnit &&
      input.quantity % ONE_UNIT !== 0 &&
      (onHand(input.variantId) + input.direction * input.quantity) %
        ONE_UNIT !==
        0
    ) {
      const message = fillText(texts.ledger.wholeQuantity, {
        name: facts.name,
      });
      throw new StockError(message, "INVALID", {
        fields: [{ field: "quantity", message }],
        details: { reason: "wholeQuantity" },
      });
    }
    const occurredAt = input.occurredAt ?? x.data.now();
    const date = input.date ?? x.dayOf(occurredAt);
    const average = averageCost(input.variantId);
    let unitCost: Price4 = internal.reversedCost ?? average;
    let after: Price4 = internal.averageAfter ?? average;
    if (
      input.direction === 1 &&
      rule?.costed === true &&
      input.unitCost !== undefined &&
      input.unitCost !== null
    ) {
      unitCost = input.unitCost;
      after = averageIn(
        onHand(input.variantId),
        average,
        input.quantity,
        input.unitCost
      );
    }
    const row = x.stores.movement.insert({
      occurred_at: occurredAt,
      date,
      variant_id: input.variantId,
      warehouse_id: input.warehouseId,
      location_id: input.locationId ?? null,
      lot_id: input.lotId ?? null,
      serial_id: input.serialId ?? null,
      direction: input.direction,
      quantity: input.quantity,
      entered_quantity: input.enteredQuantity ?? input.quantity,
      product_unit_id: input.productUnitId ?? null,
      unit_cost: unitCost,
      avg_cost_after: after,
      kind: input.kind,
      source_type: source?.type ?? null,
      source_id: source?.id ?? null,
      source_line_id: input.sourceLineId ?? null,
      reason_id: input.reasonId ?? null,
      is_manual: input.isManual === true,
      reverses_id: input.reversesId ?? null,
      attributed_warehouse_id: input.attributedWarehouseId ?? null,
      note: input.note ?? "",
      created_by: x.data.actor(),
      device_id: input.deviceId ?? null,
    }) as unknown as MovementRow;
    derived.afterMovement(row);
    return row;
  };

  /** The keys and warehouse totals a batch of changes lowers below zero, with their names. */
  const shortagesOf = (changes: readonly Change[]): Shortage[] => {
    const keys = new Map<string, Change>();
    const totals = new Map<string, Change>();
    for (const change of changes) {
      const key = `${change.variantId}|${change.warehouseId}|${change.locationKey}|${change.lotKey}`;
      const total = `${change.variantId}|${change.warehouseId}`;
      keys.set(key, {
        ...change,
        delta: (keys.get(key)?.delta ?? 0) + change.delta,
      });
      totals.set(total, {
        ...change,
        locationKey: "",
        lotKey: "",
        delta: (totals.get(total)?.delta ?? 0) + change.delta,
      });
    }
    const named = (
      change: Change,
      quantity: number,
      perKey: boolean
    ): Shortage =>
      toShortage(
        x.get<ShortageRow>(
          `SELECT ?1 AS variant_id, ?2 AS warehouse_id, p.name, p.tracking, w.name AS warehouse_name,
                  l.code AS location_code, t.lot_no, ?4 AS lot_id, NULL AS source_line_id, ?5 AS after, ?6 AS quantity
           FROM product_variant v JOIN product_product p ON p.id = v.product_id
           JOIN stock_warehouse w ON w.id = ?2
           LEFT JOIN stock_location l ON l.id = ?3 LEFT JOIN stock_lot t ON t.id = ?4
           WHERE v.id = ?1`,
          change.variantId,
          change.warehouseId,
          perKey ? change.locationKey : "",
          perKey ? change.lotKey : "",
          quantity,
          quantity - change.delta
        ) as ShortageRow
      );
    const out: Shortage[] = [];
    const shortWarehouses = new Set<string>();
    for (const change of keys.values()) {
      if (change.delta >= 0) continue;
      const quantity = (
        x.get<{ q: number }>(
          `SELECT quantity AS q FROM stock_balance
           WHERE variant_id = ? AND warehouse_id = ? AND location_key = ? AND lot_key = ?`,
          change.variantId,
          change.warehouseId,
          change.locationKey,
          change.lotKey
        ) as { q: number }
      ).q;
      if (quantity >= 0) continue;
      out.push(named(change, quantity, true));
      shortWarehouses.add(`${change.variantId}|${change.warehouseId}`);
    }
    // A warehouse total only adds news where no key of it is short already.
    for (const [total, change] of totals) {
      if (change.delta >= 0 || shortWarehouses.has(total)) continue;
      const quantity = (
        x.get<{ q: number }>(
          "SELECT quantity AS q FROM stock_summary WHERE variant_id = ? AND warehouse_id = ?",
          change.variantId,
          change.warehouseId
        ) as { q: number }
      ).q;
      if (quantity >= 0) continue;
      out.push(named(change, quantity, false));
    }
    return out;
  };

  /** One shortage as a sentence: "Ürün X (Ana depo, A-01 rafı, L1 lotu: 2 eksik)". */
  const describe = (row: Shortage): string =>
    fillText(texts.ledger.shortage, {
      name: row.productName,
      place: [
        row.warehouseName,
        row.locationCode === null
          ? null
          : fillText(texts.ledger.shortageLocation, { code: row.locationCode }),
        row.lotNo === null
          ? null
          : fillText(texts.ledger.shortageLot, { lot: row.lotNo }),
      ]
        .filter((part) => part !== null)
        .join(", "),
      quantity: toDecimalText(-row.after, 4),
    });

  /** The first three shortages named, and how many more. */
  const listOf = (rows: readonly Shortage[]): string => {
    const named = [...new Set(rows.map(describe))];
    return `${named.slice(0, 3).join("; ")}${
      named.length > 3
        ? fillText(texts.ledger.more, { count: named.length - 3 })
        : ""
    }`;
  };

  /**
   * Refuses shortages under the negative stock policy: a lot or a serial-tracked item never goes
   * below zero; `forbid` refuses every shortage; `warn` refuses unless the user confirmed.
   */
  const refuseShortages = (
    shortages: readonly Shortage[],
    allowNegative: boolean,
    sentences: { tracked: string; warn: string; forbid: string }
  ): void => {
    if (shortages.length === 0) return;
    const policy = x.policy();
    const tracked = shortages.filter(
      (row) => row.tracking !== "none" || row.lotId !== null
    );
    if (
      tracked.length === 0 &&
      (policy === "allow" || (policy === "warn" && allowNegative))
    )
      return;
    const shown = tracked.length > 0 ? tracked : shortages;
    throw new StockError(
      fillText(
        tracked.length > 0
          ? sentences.tracked
          : policy === "warn"
            ? sentences.warn
            : sentences.forbid,
        { list: listOf(shown) }
      ),
      "BLOCKED",
      {
        details: {
          reason: "negative_stock",
          shortages: shown.map((row) => ({ ...row })),
          confirmable: tracked.length === 0 && policy === "warn",
        },
      }
    );
  };

  /** The standing issue a serial number went out by, besides the batch being written. */
  const soldBefore = (
    serialId: string,
    batch: readonly string[]
  ): MovementRow | undefined =>
    x.get<MovementRow>(
      `SELECT * FROM stock_movement m
       WHERE m.serial_id = ? AND m.direction = -1 AND m.kind = 'issue' AND m.reverses_id IS NULL
         AND m.id NOT IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
      serialId,
      JSON.stringify(batch)
    );

  /**
   * One serial number is one unit in one place (scenario 4): after a batch, each serial it moved
   * stays at or above zero everywhere outside the scrap warehouse, and at most one unit in all.
   * A serial number that leaves from where it is not, or comes in while it is in stock, is
   * refused; one that already went out by an issue says so (`details.reason` `"already_sold"`).
   */
  const refuseSerialPlaces = (rows: readonly MovementRow[]): void => {
    const serials = [
      ...new Set(
        rows.flatMap((row) => (row.serial_id === null ? [] : [row.serial_id]))
      ),
    ];
    for (const serialId of serials) {
      const place = x.get<{ low: number; total: number; serial_no: string }>(
        `SELECT MIN(q) AS low, SUM(q) AS total, (SELECT serial_no FROM stock_serial WHERE id = ?1) AS serial_no FROM (
           SELECT SUM(m.direction * m.quantity) AS q FROM stock_movement m JOIN stock_warehouse w ON w.id = m.warehouse_id
           WHERE m.serial_id = ?1 AND COALESCE(w.virtual_kind, '') <> 'scrap'
           GROUP BY m.warehouse_id, COALESCE(m.location_id, ''))`,
        serialId
      ) as { low: number | null; total: number | null; serial_no: string };
      const total = place.total ?? 0;
      // Nowhere before the batch, and gone by an issue: sold, not in another warehouse.
      const moved = rows.reduce(
        (sum, row) =>
          row.serial_id === serialId ? sum + row.direction * row.quantity : sum,
        0
      );
      const sold =
        total < 0 && total - moved <= 0
          ? soldBefore(
              serialId,
              rows.map((row) => row.id)
            )
          : undefined;
      if (sold !== undefined) {
        const message = fillText(texts.serials.alreadySold, {
          serial: place.serial_no,
        });
        throw new StockError(message, "INVALID", {
          fields: [{ field: "serialId", message }],
          details: {
            reason: "already_sold",
            serialId,
            serialNo: place.serial_no,
            source:
              sold.source_type === null
                ? null
                : { type: sold.source_type, id: sold.source_id },
          },
        });
      }
      if ((place.low ?? 0) < 0)
        x.fail(
          "INVALID",
          fillText(texts.serials.notHere, { serial: place.serial_no }),
          "serialId"
        );
      if (total > ONE_UNIT)
        x.fail(
          "INVALID",
          fillText(texts.serials.inStock, { serial: place.serial_no }),
          "serialId"
        );
    }
  };

  /**
   * Writes movements in one transaction (stock extraction §5.2) and answers their ids, in order.
   * What the batch takes below zero is refused under the negative stock policy (nothing is
   * written then); `stock.movement.posted` tells the program.
   */
  const post = (
    source: MovementSource | null,
    inputs: readonly MovementInput[],
    options: PostOptions = {}
  ): MovementId[] =>
    x.data.transaction(() => {
      const rows = inputs.map((input) => writeOne(input, source));
      refuseSerialPlaces(rows);
      refuseShortages(
        shortagesOf(
          rows.map((row) => ({
            variantId: row.variant_id,
            warehouseId: row.warehouse_id,
            locationKey: row.location_id ?? "",
            lotKey: row.lot_id ?? "",
            delta: row.direction * row.quantity,
          }))
        ),
        options.allowNegative === true,
        {
          tracked: texts.ledger.negativeTracked,
          warn: texts.ledger.negativeWarn,
          forbid: texts.ledger.negativeForbid,
        }
      );
      const ids = rows.map((row) => row.id);
      if (ids.length > 0)
        x.emit({
          type: "stock.movement.posted",
          source,
          movementIds: ids,
          variantIds: [...new Set(rows.map((row) => row.variant_id))],
        });
      return ids;
    });

  /** The movements of a source not reversed yet and not reversals themselves, newest first. */
  const standing = (source: MovementSource): MovementRow[] =>
    x.all<MovementRow>(
      `SELECT * FROM stock_movement m WHERE m.source_type = ? AND m.source_id = ? AND m.reverses_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)
       ORDER BY m.created_at DESC, m.id DESC`,
      source.type,
      source.id
    );

  /**
   * The average cost once a costed inbound movement is taken back (`averageOut`); when the pool
   * cannot give its value back, the average written just before that movement (none: 0).
   */
  const averageWithout = (movement: MovementRow): Price4 =>
    averageOut(
      onHand(movement.variant_id),
      averageCost(movement.variant_id),
      movement.quantity as Qty4,
      movement.unit_cost as Price4
    ) ??
    ((x.get<{ avg_cost_after: number }>(
      `SELECT avg_cost_after FROM stock_movement WHERE variant_id = ?1
         AND (created_at < ?2 OR (created_at = ?2 AND id < ?3))
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      movement.variant_id,
      movement.created_at,
      movement.id
    )?.avg_cost_after ?? 0) as Price4);

  /**
   * The keys and warehouse totals undoing a source's movements would push below zero: the net
   * change per key, so two lines on one key count together. Only keys the undo lowers count; a
   * key already below zero that the undo lowers further counts too.
   */
  const reversalShortages = (source: MovementSource): Shortage[] => {
    const params: SqlValue[] = [source.type, source.id];
    const keys = x
      .all<ShortageRow>(
        `WITH c AS (SELECT variant_id, warehouse_id, COALESCE(location_id, '') AS location_key,
                         COALESCE(lot_id, '') AS lot_key, -SUM(direction * quantity) AS change,
                         MIN(source_line_id) AS source_line_id
                  FROM stock_movement WHERE source_type = ? AND source_id = ? GROUP BY 1, 2, 3, 4)
       SELECT c.variant_id, c.warehouse_id, p.name, p.tracking, w.name AS warehouse_name, l.code AS location_code,
              t.lot_no, c.lot_key AS lot_id, c.source_line_id, COALESCE(b.quantity, 0) + c.change AS after,
              COALESCE(b.quantity, 0) AS quantity
       FROM c JOIN product_variant v ON v.id = c.variant_id JOIN product_product p ON p.id = v.product_id
       JOIN stock_warehouse w ON w.id = c.warehouse_id LEFT JOIN stock_location l ON l.id = c.location_key
       LEFT JOIN stock_lot t ON t.id = c.lot_key
       LEFT JOIN stock_balance b ON b.variant_id = c.variant_id AND b.warehouse_id = c.warehouse_id
         AND b.location_key = c.location_key AND b.lot_key = c.lot_key
       WHERE c.change < 0 AND COALESCE(b.quantity, 0) + c.change < 0
       ORDER BY c.source_line_id, c.variant_id, c.warehouse_id, c.location_key, c.lot_key`,
        ...params
      )
      .map(toShortage);
    const totals = x
      .all<ShortageRow>(
        `WITH c AS (SELECT variant_id, warehouse_id, -SUM(direction * quantity) AS change,
                         MIN(source_line_id) AS source_line_id
                  FROM stock_movement WHERE source_type = ? AND source_id = ? GROUP BY 1, 2)
       SELECT c.variant_id, c.warehouse_id, p.name, p.tracking, w.name AS warehouse_name, NULL AS location_code,
              NULL AS lot_no, NULL AS lot_id, c.source_line_id, COALESCE(s.quantity, 0) + c.change AS after,
              COALESCE(s.quantity, 0) AS quantity
       FROM c JOIN product_variant v ON v.id = c.variant_id JOIN product_product p ON p.id = v.product_id
       JOIN stock_warehouse w ON w.id = c.warehouse_id
       LEFT JOIN stock_summary s ON s.variant_id = c.variant_id AND s.warehouse_id = c.warehouse_id
       WHERE c.change < 0 AND COALESCE(s.quantity, 0) + c.change < 0
       ORDER BY c.source_line_id, c.variant_id, c.warehouse_id`,
        ...params
      )
      .map(toShortage);
    // A warehouse total only adds news where no key of it is short already.
    const named = new Set(
      keys.map((row) => `${row.variantId}|${row.warehouseId}`)
    );
    return [
      ...keys,
      ...totals.filter(
        (row) => !named.has(`${row.variantId}|${row.warehouseId}`)
      ),
    ];
  };

  /**
   * Serial numbers an undo would put in two places at once or take from where they no longer
   * are: per serial, its own movements plus the undo, outside the scrap warehouse, must stay at or
   * above zero everywhere and at most one unit in all.
   */
  const reversalSerialConflicts = (source: MovementSource): SerialConflict[] =>
    x
      .all<{
        serial_id: string;
        serial_no: string;
        name: string;
        source_line_id: string | null;
      }>(
        `WITH c AS (SELECT serial_id, warehouse_id, COALESCE(location_id, '') AS location_key,
                           -SUM(direction * quantity) AS change, MIN(source_line_id) AS source_line_id
                    FROM stock_movement WHERE source_type = ? AND source_id = ? AND serial_id IS NOT NULL GROUP BY 1, 2, 3),
              n AS (SELECT m.serial_id, m.warehouse_id, COALESCE(m.location_id, '') AS location_key,
                           SUM(m.direction * m.quantity) AS q
                    FROM stock_movement m JOIN stock_warehouse w ON w.id = m.warehouse_id
                    WHERE m.serial_id IN (SELECT serial_id FROM c) AND COALESCE(w.virtual_kind, '') <> 'scrap'
                    GROUP BY 1, 2, 3),
              a AS (SELECT n.serial_id, n.q + COALESCE(c.change, 0) AS after FROM n
                    LEFT JOIN c ON c.serial_id = n.serial_id AND c.warehouse_id = n.warehouse_id
                      AND c.location_key = n.location_key)
         SELECT a.serial_id, s.serial_no, p.name,
                (SELECT MIN(c.source_line_id) FROM c WHERE c.serial_id = a.serial_id) AS source_line_id
         FROM a JOIN stock_serial s ON s.id = a.serial_id JOIN product_variant v ON v.id = s.variant_id
         JOIN product_product p ON p.id = v.product_id
         GROUP BY a.serial_id HAVING MIN(a.after) < 0 OR SUM(a.after) > ?
         ORDER BY s.serial_key, a.serial_id`,
        source.type,
        source.id,
        10_000
      )
      .map((row) => ({
        serialId: row.serial_id,
        serialNo: row.serial_no,
        productName: row.name,
        sourceLineId: row.source_line_id,
      }));

  /** The card of a source a newer standing movement of the same source type stands over. */
  const supersededCard = (source: MovementSource): string | undefined =>
    x.get<{ name: string }>(
      `SELECT p.name FROM stock_movement m
         JOIN stock_movement n ON n.variant_id = m.variant_id AND n.warehouse_id = m.warehouse_id
           AND n.source_type = m.source_type AND n.source_id <> m.source_id
           AND (n.created_at, n.id) > (m.created_at, m.id)
         JOIN product_variant v ON v.id = m.variant_id JOIN product_product p ON p.id = v.product_id
        WHERE m.source_type = ? AND m.source_id = ? AND m.reverses_id IS NULL AND n.reverses_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id IN (m.id, n.id))
        LIMIT 1`,
      source.type,
      source.id
    )?.name;

  /**
   * Writes the opposite of every standing movement of a source, newest first (cancelling an
   * approved document): a costed inbound movement taken back also takes its cost out of the
   * average, and the reversal carries that cost, so the value it removes is the value it added.
   * First a serial number the undo would put in two places, then what it would take below zero
   * under the negative stock policy, is refused (nothing is written then); with `onlyLatest`,
   * before both, a source a newer one of its type stands over. Answers the ids of the
   * reversing movements.
   */
  const reverse = (
    source: MovementSource,
    options: ReverseOptions = {}
  ): MovementId[] =>
    x.data.transaction(() => {
      const over =
        options.onlyLatest === true ? supersededCard(source) : undefined;
      if (over !== undefined)
        throw new StockError(
          fillText(texts.ledger.superseded, { name: over }),
          "BLOCKED",
          { details: { reason: "superseded" } }
        );
      const conflicts = reversalSerialConflicts(source);
      if (conflicts.length > 0)
        throw new StockError(
          fillText(texts.ledger.reverseSerial, {
            list: conflicts
              .slice(0, 3)
              .map((row) => `${row.productName} ${row.serialNo}`)
              .join(", "),
          }),
          "BLOCKED",
          {
            details: {
              reason: "negative_stock",
              serialConflicts: conflicts.map((row) => ({ ...row })),
            },
          }
        );
      refuseShortages(
        reversalShortages(source),
        options.allowNegative === true,
        {
          tracked: texts.ledger.reverseTracked,
          warn: texts.ledger.reverseWarn,
          forbid: texts.ledger.reverseForbid,
        }
      );
      const rows: MovementRow[] = [];
      for (const movement of standing(source)) {
        const takesCostBack =
          movement.direction === 1 &&
          x.movementKinds.get(movement.kind)?.costed === true &&
          derived.virtualKind(movement.warehouse_id) !== "scrap";
        const internal = takesCostBack
          ? {
              averageAfter: averageWithout(movement),
              reversedCost: movement.unit_cost as Price4,
              reversal: true as const,
            }
          : { reversal: true as const };
        rows.push(
          writeOne(
            {
              variantId: movement.variant_id,
              warehouseId: movement.warehouse_id,
              locationId: movement.location_id,
              lotId: movement.lot_id,
              serialId: movement.serial_id,
              direction: movement.direction === 1 ? -1 : 1,
              quantity: movement.quantity as Qty4,
              enteredQuantity: movement.entered_quantity as Qty4,
              productUnitId: movement.product_unit_id,
              kind: movement.kind,
              sourceLineId: movement.source_line_id,
              reversesId: movement.id,
              attributedWarehouseId: movement.attributed_warehouse_id,
              note: texts.ledger.reversalNote,
            },
            source,
            internal
          )
        );
      }
      const ids = rows.map((row) => row.id);
      if (ids.length > 0)
        x.emit({
          type: "stock.movement.posted",
          source,
          movementIds: ids,
          variantIds: [...new Set(rows.map((row) => row.variant_id))],
        });
      return ids;
    });

  /** On hand less reserved of a variant in a warehouse (optionally one lot, one location). */
  const available = (
    variantId: VariantId,
    warehouseId: WarehouseId,
    options: { lotId?: string | null; locationId?: LocationId | null } = {}
  ): Qty4 => {
    const conditions = ["variant_id = ?", "warehouse_id = ?"];
    const params: SqlValue[] = [variantId, warehouseId];
    if (options.lotId !== undefined) {
      conditions.push("lot_key = ?");
      params.push(options.lotId ?? "");
    }
    if (options.locationId !== undefined) {
      conditions.push("location_key = ?");
      params.push(options.locationId ?? "");
    }
    return (
      x.get<{ q: number }>(
        `SELECT COALESCE(SUM(quantity - reserved), 0) AS q FROM stock_balance WHERE ${conditions.join(" AND ")}`,
        ...params
      ) as { q: number }
    ).q as Qty4;
  };

  /**
   * What of a variant in a warehouse can be sold now: on hand less what is reserved, without the
   * stock on return, quarantine and receiving locations.
   */
  const sellable = (variantId: VariantId, warehouseId: WarehouseId): Qty4 =>
    (
      x.get<{ q: number }>(
        `SELECT COALESCE(SUM(b.quantity - b.reserved), 0) AS q
         FROM stock_balance b LEFT JOIN stock_location l ON l.id = b.location_key
         WHERE b.variant_id = ? AND b.warehouse_id = ? AND ${SELLABLE_LOCATION_SQL}`,
        variantId,
        warehouseId
      ) as { q: number }
    ).q as Qty4;

  /**
   * A location a sale, dispatch, transfer or custody slip takes from without naming it: null
   * when it may (or for no location); its code when it is a return, quarantine or receiving one.
   */
  const unsellableLocation = (
    locationId: LocationId | null
  ): { code: string } | null => {
    if (locationId === null) return null;
    const location = x.get<{ code: string; kind: string }>(
      "SELECT code, kind FROM stock_location WHERE id = ?",
      locationId
    );
    return location !== undefined && UNSELLABLE.has(location.kind)
      ? { code: location.code }
      : null;
  };

  // ------------------------------------------------------------------ reservations ---

  type ReservationRow = {
    id: string;
    version: number;
    source_type: string;
    source_id: string;
    variant_id: string;
    warehouse_id: string;
    quantity: number;
    released_at: string | null;
  };

  const toReservation = (row: ReservationRow): Reservation => ({
    id: row.id,
    version: row.version,
    source: { type: row.source_type, id: row.source_id },
    variantId: row.variant_id,
    warehouseId: row.warehouse_id,
    quantity: row.quantity as Qty4,
    releasedAt: row.released_at,
  });

  const reservationOf = (source: MovementSource): ReservationRow | undefined =>
    x.get<ReservationRow>(
      `SELECT id, version, source_type, source_id, variant_id, warehouse_id, quantity, released_at
       FROM stock_reservation WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL`,
      source.type,
      source.id
    );

  /**
   * Holds `quantity` of a variant in a warehouse for a source (a marketplace order line; stock
   * extraction SÇ15): the source's one reservation, added or moved. The balances' reserved
   * figure follows; nothing changes when the source already holds exactly that.
   */
  const reserve = (input: ReserveInput): void =>
    x.data.transaction(() => {
      if (!Number.isSafeInteger(input.quantity) || input.quantity < 0)
        throw new TypeError(
          `reserve: the quantity is a whole Qty4 from 0, got ${String(input.quantity)}`
        );
      const current = reservationOf(input.source);
      if (current === undefined) {
        x.stores.reservation.insert({
          source_type: input.source.type,
          source_id: input.source.id,
          variant_id: input.variantId,
          warehouse_id: input.warehouseId,
          quantity: input.quantity,
          released_at: null,
        });
      } else {
        if (
          current.released_at === null &&
          current.variant_id === input.variantId &&
          current.warehouse_id === input.warehouseId &&
          current.quantity === input.quantity
        )
          return;
        x.stores.reservation.update(current.id, current.version, {
          variant_id: input.variantId,
          warehouse_id: input.warehouseId,
          quantity: input.quantity,
          released_at: null,
        });
        if (
          current.variant_id !== input.variantId ||
          current.warehouse_id !== input.warehouseId
        )
          derived.afterReservation(current.variant_id, current.warehouse_id);
      }
      derived.afterReservation(input.variantId, input.warehouseId);
      x.emit({
        type: "stock.reservation.changed",
        source: input.source,
        variantId: input.variantId,
        warehouseId: input.warehouseId,
      });
    });

  /** Lets go of what a source holds; answers whether it held anything. */
  const release = (source: MovementSource): boolean =>
    x.data.transaction(() => {
      const current = reservationOf(source);
      if (current === undefined || current.released_at !== null) return false;
      x.stores.reservation.update(current.id, current.version, {
        released_at: x.data.now(),
      });
      derived.afterReservation(current.variant_id, current.warehouse_id);
      x.emit({
        type: "stock.reservation.changed",
        source,
        variantId: current.variant_id,
        warehouseId: current.warehouse_id,
      });
      return true;
    });

  /** A source's reservation (released or not), or null. */
  const reservation = (source: MovementSource): Reservation | null => {
    const row = reservationOf(source);
    return row === undefined ? null : toReservation(row);
  };

  /** The open reservations of a variant (in one warehouse, or all). */
  const reservations = (
    variantId: VariantId,
    warehouseId: WarehouseId | null = null
  ): Reservation[] =>
    x
      .all<ReservationRow>(
        `SELECT id, version, source_type, source_id, variant_id, warehouse_id, quantity, released_at
         FROM stock_reservation WHERE variant_id = ? AND released_at IS NULL AND deleted_at IS NULL AND quantity > 0
           ${warehouseId === null ? "" : "AND warehouse_id = ?"}
         ORDER BY created_at, id`,
        variantId,
        ...(warehouseId === null ? [] : [warehouseId])
      )
      .map(toReservation);

  // ---------------------------------------------------------------------- reading ---

  /** One movement, or null. */
  const movement = (id: MovementId): Movement | null => {
    const row = x.get<MovementRow>(
      "SELECT * FROM stock_movement WHERE id = ?",
      id
    );
    return row === undefined ? null : toMovement(row);
  };

  /** Every movement of a source, in ledger order. */
  const movementsOf = (source: MovementSource): Movement[] =>
    x
      .all<MovementRow>(
        `SELECT * FROM stock_movement WHERE source_type = ? AND source_id = ? ORDER BY created_at, id`,
        source.type,
        source.id
      )
      .map(toMovement);

  return {
    post,
    reverse,
    isSuperseded: (source) => supersededCard(source) !== undefined,
    reversalShortages,
    reversalSerialConflicts,
    available,
    sellable,
    unsellableLocation,
    onHand,
    averageCost,
    reserve,
    release,
    reservation,
    reservations,
    movement,
    movementsOf,
  };
};

export { createLedger, SELLABLE_LOCATION_SQL, toMovement };
export type { Ledger, MovementRow };
