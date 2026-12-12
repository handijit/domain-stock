import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Qty4 } from "@handijitcom/decimal";
import type { VariantId } from "@handijitcom/domain-product";

import type {
  LocationId,
  LotId,
  MovementId,
  WarehouseId,
} from "@handijitcom/domain-stock";

import type { Internals } from "./context";

/** One frozen balance of a count's scope. */
type SnapshotRow = {
  variantId: VariantId;
  locationId: LocationId | null;
  lotId: LotId | null;
  quantity: Qty4;
};

/** One movement after a count's mark: its place in the ledger and its signed quantity. */
type MovedRow = {
  id: MovementId;
  createdAt: string;
  variantId: VariantId;
  locationId: LocationId | null;
  lotId: LotId | null;
  quantity: Qty4;
};

/**
 * The count core (stock extraction SÇ5): the tables of a count live in the engine; the arithmetic
 * lives here, once. A count freezes its scope with a `snapshot` and the ledger's `mark` (the
 * last movement); every reading keeps the mark of its own moment; a difference ignores what moved
 * between the freeze and the reading: `counted − (snapshot + movements after the freeze up to the
 * reading's mark)`. Marks compare in ledger order, `(created_at, id)` (SÇ12).
 */
/** The count core's operations. */
type Count = {
  readonly mark: () => MovementId | null;
  readonly isAfter: (id: MovementId, after: MovementId | null) => boolean;
  readonly snapshot: (input: {
    warehouseId: WarehouseId;
    variantIds?: readonly VariantId[] | null;
    locationIds?: readonly (LocationId | null)[] | null;
  }) => SnapshotRow[];
  readonly movementsSince: (input: {
    warehouseId: WarehouseId;
    after: MovementId | null;
    until?: MovementId | null;
  }) => MovedRow[];
  readonly difference: (counted: Qty4, system: Qty4, between: Qty4) => Qty4;
};

const createCount = (x: Internals): Count => {
  /** The last movement in ledger order: the ledger's own clock; null on an empty ledger. */
  const mark = (): MovementId | null =>
    x.get<{ id: string }>(
      "SELECT id FROM stock_movement ORDER BY created_at DESC, id DESC LIMIT 1"
    )?.id ?? null;

  const positionOf = (id: MovementId): { created_at: string; id: string } => {
    const row = x.get<{ created_at: string; id: string }>(
      "SELECT created_at, id FROM stock_movement WHERE id = ?",
      id
    );
    if (row === undefined) throw new TypeError(`count: no movement ${id}`);
    return row;
  };

  /** Whether movement `id` comes after `mark` in the ledger (every movement comes after null). */
  const isAfter = (id: MovementId, after: MovementId | null): boolean => {
    if (after === null) return true;
    const a = positionOf(id);
    const b = positionOf(after);
    return (
      a.created_at > b.created_at ||
      (a.created_at === b.created_at && a.id > b.id)
    );
  };

  /**
   * The balances of a warehouse other than zero (a count's frozen system quantities), for the
   * variants and locations given or all, in key order.
   */
  const snapshot = (input: {
    warehouseId: WarehouseId;
    variantIds?: readonly VariantId[] | null;
    locationIds?: readonly (LocationId | null)[] | null;
  }): SnapshotRow[] => {
    const conditions = ["warehouse_id = ?", "quantity <> 0"];
    const params: SqlValue[] = [input.warehouseId];
    if (input.variantIds !== undefined && input.variantIds !== null) {
      conditions.push("variant_id IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(input.variantIds));
    }
    if (input.locationIds !== undefined && input.locationIds !== null) {
      conditions.push("location_key IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(input.locationIds.map((id) => id ?? "")));
    }
    return x
      .all<{
        variant_id: string;
        location_key: string;
        lot_key: string;
        quantity: number;
      }>(
        `SELECT variant_id, location_key, lot_key, quantity FROM stock_balance
         WHERE ${conditions.join(" AND ")} ORDER BY variant_id, location_key, lot_key`,
        ...params
      )
      .map((row) => ({
        variantId: row.variant_id,
        locationId: row.location_key === "" ? null : row.location_key,
        lotId: row.lot_key === "" ? null : row.lot_key,
        quantity: row.quantity as Qty4,
      }));
  };

  /**
   * The movements of a warehouse after `after` (a count's freeze; null: from the start) and up to
   * `until` (a reading's mark; null: to now), in ledger order, quantities signed.
   */
  const movementsSince = (input: {
    warehouseId: WarehouseId;
    after: MovementId | null;
    until?: MovementId | null;
  }): MovedRow[] => {
    const conditions = ["warehouse_id = ?"];
    const params: SqlValue[] = [input.warehouseId];
    if (input.after !== null) {
      const from = positionOf(input.after);
      conditions.push("(created_at > ? OR (created_at = ? AND id > ?))");
      params.push(from.created_at, from.created_at, from.id);
    }
    if (input.until !== undefined && input.until !== null) {
      const to = positionOf(input.until);
      conditions.push("(created_at < ? OR (created_at = ? AND id <= ?))");
      params.push(to.created_at, to.created_at, to.id);
    }
    return x
      .all<{
        id: string;
        created_at: string;
        variant_id: string;
        location_id: string | null;
        lot_id: string | null;
        quantity: number;
      }>(
        `SELECT id, created_at, variant_id, location_id, lot_id, direction * quantity AS quantity
         FROM stock_movement WHERE ${conditions.join(" AND ")} ORDER BY created_at, id`,
        ...params
      )
      .map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        variantId: row.variant_id,
        locationId: row.location_id,
        lotId: row.lot_id,
        quantity: row.quantity as Qty4,
      }));
  };

  /** A count's difference: what was counted less the frozen quantity and what moved since. */
  const difference = (counted: Qty4, system: Qty4, between: Qty4): Qty4 =>
    (counted - (system + between)) as Qty4;

  return { mark, isAfter, snapshot, movementsSince, difference };
};

export { createCount };
export type { Count, MovedRow, SnapshotRow };
