import { uniqueKey } from "@handijitcom/data";
import type { Qty4 } from "@handijitcom/decimal";

import { fillText, ONE_UNIT, StockError } from "@handijitcom/domain-stock";
import type {
  LocationId,
  LocationMoveInput,
  LotId,
  SerialId,
} from "@handijitcom/domain-stock";

import type { Internals, VariantFacts } from "./context";
import type { Ledger } from "./ledger";

/** One lot's share of a move. */
type Part = { lotId: LotId | null; lotNo: string | null; quantity: Qty4 };

/** What a location move did. */
type LocationMoveResult = {
  moved: Qty4;
  parts: { lotNo: string | null; quantity: Qty4 }[];
};

/**
 * Moves stock from one location to another inside one warehouse (put-away, re-slotting; 1.x
 * `shelf-move.service`): no document, a pair of `shelf_move` movements per lot in one
 * transaction, out of the source location and into the target. The warehouse's quantity and the
 * average cost do not change; a source location never goes below zero, whatever the policy.
 */
const createLocationMove = (x: Internals, ledger: Ledger) => {
  const { texts } = x;
  const tm = texts.moves;

  const refuse = (field: string, message: string): never =>
    x.fail("INVALID", message, field);

  /** The location, checked to belong to the warehouse; null is "on no location". */
  const locationOf = (
    warehouseId: string,
    locationId: LocationId | null,
    field: string,
    mustBeActive: boolean
  ): { id: LocationId | null; code: string | null } => {
    if (locationId === null) return { id: null, code: null };
    const row = x.get<{ warehouse_id: string; code: string; status: string }>(
      "SELECT warehouse_id, code, status FROM stock_location WHERE id = ? AND deleted_at IS NULL",
      locationId
    );
    if (row === undefined || row.warehouse_id !== warehouseId)
      return refuse(field, texts.locations.notInWarehouse);
    if (mustBeActive && row.status !== "active")
      return refuse(field, fillText(tm.passive, { code: row.code }));
    return { id: locationId, code: row.code };
  };

  /** What leaves the source location: the named lot, the location's lots by expiry, or no lot. */
  const partsOf = (
    input: LocationMoveInput,
    facts: VariantFacts,
    from: LocationId | null
  ): { parts: Part[]; serialId: SerialId | null } => {
    if (facts.tracking === "serial") {
      const serialNo = (input.serialNo ?? "").trim();
      if (serialNo === "") return refuse("serialNo", tm.serialRequired);
      if (input.quantity !== ONE_UNIT) return refuse("quantity", tm.serialOne);
      const serial = x.get<{
        id: string;
        status: string | null;
        warehouse_id: string | null;
        location_id: string | null;
      }>(
        `SELECT s.id, st.status, st.warehouse_id, st.location_id FROM stock_serial s
         LEFT JOIN stock_serial_state st ON st.serial_id = s.id
         WHERE s.variant_id = ? AND s.serial_key = ? AND s.deleted_at IS NULL`,
        input.variantId,
        uniqueKey(serialNo)
      );
      if (
        serial === undefined ||
        serial.status !== "in_stock" ||
        serial.warehouse_id !== input.warehouseId ||
        serial.location_id !== from
      )
        return refuse(
          "serialNo",
          fillText(tm.serialNotHere, { serial: serialNo })
        );
      return {
        parts: [{ lotId: null, lotNo: null, quantity: ONE_UNIT as Qty4 }],
        serialId: serial.id,
      };
    }
    if (facts.tracking !== "lot")
      return {
        parts: [{ lotId: null, lotNo: null, quantity: input.quantity }],
        serialId: null,
      };
    const lotNo = input.lotNo ?? null;
    if (lotNo !== null) {
      const lot = x.get<{ id: string; lot_no: string }>(
        "SELECT id, lot_no FROM stock_lot WHERE product_id = ? AND lot_key = ? AND deleted_at IS NULL",
        facts.productId,
        uniqueKey(lotNo)
      );
      if (lot === undefined)
        return refuse("lotNo", fillText(tm.lotMissing, { lot: lotNo }));
      return {
        parts: [{ lotId: lot.id, lotNo: lot.lot_no, quantity: input.quantity }],
        serialId: null,
      };
    }
    // No lot named: the location's lots, the soonest expiry first (what a picker would take).
    const lots = x.all<{ lot_id: string; lot_no: string; quantity: number }>(
      `SELECT b.lot_key AS lot_id, t.lot_no, b.quantity - b.reserved AS quantity
       FROM stock_balance b JOIN stock_lot t ON t.id = b.lot_key
       WHERE b.variant_id = ? AND b.warehouse_id = ? AND b.location_key = ? AND b.quantity - b.reserved > 0
       ORDER BY t.expires_on IS NULL, t.expires_on, t.first_in, t.lot_no`,
      input.variantId,
      input.warehouseId,
      from ?? ""
    );
    const parts: Part[] = [];
    let remaining = input.quantity as number;
    for (const lot of lots) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lot.quantity);
      parts.push({
        lotId: lot.lot_id,
        lotNo: lot.lot_no,
        quantity: take as Qty4,
      });
      remaining -= take;
    }
    if (remaining > 0)
      throw new StockError(
        fillText(tm.shelfShort, { name: facts.name }),
        "BLOCKED",
        {
          fields: [{ field: "quantity", message: tm.shelfShortField }],
          details: { reason: "negative_stock" },
        }
      );
    return { parts, serialId: null };
  };

  return (input: LocationMoveInput): LocationMoveResult =>
    x.data.transaction(() => {
      const warehouse = x.get<{ virtual_kind: string | null }>(
        "SELECT virtual_kind FROM stock_warehouse WHERE id = ? AND deleted_at IS NULL",
        input.warehouseId
      );
      if (warehouse === undefined)
        x.fail("NOT_FOUND", texts.warehouses.notFound);
      if (warehouse.virtual_kind !== null)
        refuse("warehouseId", tm.virtualWarehouse);
      const facts = x.variantFacts(input.variantId);
      if (facts === undefined) x.fail("NOT_FOUND", tm.productMissing);
      if (facts.kind === "service") refuse("variantId", tm.service);
      if (facts.kind === "labor") refuse("variantId", tm.labor);
      if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0)
        refuse("quantity", tm.quantity);
      if (input.fromLocationId === input.toLocationId)
        refuse("toLocationId", tm.sameLocation);
      const from = locationOf(
        input.warehouseId,
        input.fromLocationId,
        "fromLocationId",
        false
      );
      const to = locationOf(
        input.warehouseId,
        input.toLocationId,
        "toLocationId",
        true
      );
      const { parts, serialId } = partsOf(input, facts, from.id);
      for (const part of parts) {
        const available = ledger.available(input.variantId, input.warehouseId, {
          lotId: part.lotId,
          locationId: from.id,
        });
        if (available < part.quantity)
          throw new StockError(
            fillText(tm.locationShort, {
              name: facts.name,
              location: from.code ?? tm.noLocation,
            }),
            "BLOCKED",
            {
              fields: [{ field: "quantity", message: tm.locationShortField }],
              details: { reason: "negative_stock" },
            }
          );
      }
      const occurredAt = x.data.now();
      const common = {
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        serialId,
        kind: "shelf_move" as const,
        isManual: true,
        note: input.note ?? "",
        occurredAt,
        date: x.dayOf(occurredAt),
      };
      ledger.post(
        null,
        parts.flatMap((part) => [
          {
            ...common,
            locationId: from.id,
            lotId: part.lotId,
            direction: -1 as const,
            quantity: part.quantity,
          },
          {
            ...common,
            locationId: to.id,
            lotId: part.lotId,
            direction: 1 as const,
            quantity: part.quantity,
          },
        ])
      );
      return {
        moved: input.quantity,
        parts: parts.map((part) => ({
          lotNo: part.lotNo,
          quantity: part.quantity,
        })),
      };
    });
};

export { createLocationMove };
export type { LocationMoveResult };
