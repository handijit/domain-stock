import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Qty4 } from "@handijitcom/decimal";

import {
  allocationKey,
  ISSUABLE_LOT_STATUSES,
} from "@handijitcom/domain-stock";
import type {
  AllocateInput,
  Allocation,
  AllocationPart,
} from "@handijitcom/domain-stock";

import type { Catalog } from "./catalog";
import type { Internals } from "./context";
import { SELLABLE_LOCATION_SQL } from "./ledger";
import { lotOrder } from "./lots";

const ISSUABLE = ISSUABLE_LOT_STATUSES.map((status) => `'${status}'`).join(
  ", "
);

/**
 * Where an outbound quantity comes from, key by key (location and lot), from what is on hand
 * (1.x `allocate`). A lot product takes its lots by the rule (the first to expire first, or the
 * first in; never a blocked lot or an expired use-by lot; never one that expires before the
 * customer's minimum) unless the line names one. A line that names a location takes from it only;
 * one without takes from the variant's default location first, then the others with stock, by
 * code (with `sellableOnly`, never a return, quarantine or receiving location). A supplier return
 * takes what waits on quarantine and return locations first, any lot but a destroyed one. `taken`
 * carries what earlier lines of the document took. What is missing is the caller's to decide.
 */
const createAllocate =
  (x: Internals, catalog: Catalog) =>
  (input: AllocateInput): Allocation => {
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 0)
      throw new TypeError(
        `allocate: the quantity is a whole Qty4 from 0, got ${String(input.quantity)}`
      );
    const facts = x.variantFacts(input.variantId);
    if (facts === undefined)
      x.fail("NOT_FOUND", x.texts.moves.productMissing, "variantId");
    const taken = input.taken ?? new Map<string, number>();
    const named = input.locationId ?? null;
    const conditions = [
      "b.variant_id = ?",
      "b.warehouse_id = ?",
      "b.quantity > 0",
    ];
    const params: SqlValue[] = [input.variantId, input.warehouseId];
    let order = `${input.returning === true ? "COALESCE(l.kind IN ('quarantine', 'return'), 0) DESC, " : ""}b.location_key = ? DESC, l.code, b.location_key, b.lot_key`;
    if (named !== null) {
      conditions.push("b.location_key = ?");
      params.push(named);
    } else if (input.sellableOnly === true)
      conditions.push(SELLABLE_LOCATION_SQL);
    if (facts.tracking === "lot") {
      if (input.lotId !== undefined && input.lotId !== null) {
        conditions.push("b.lot_key = ?");
        params.push(input.lotId);
      } else if (input.returning === true) {
        conditions.push("b.lot_key <> '' AND t.status <> 'destroyed'");
        order = `${lotOrder("fefo")}, ${order}`;
      } else {
        conditions.push(`b.lot_key <> '' AND t.status IN (${ISSUABLE})`);
        if (facts.expiryKind === "use_by") {
          conditions.push("(t.expires_on IS NULL OR t.expires_on >= ?)");
          params.push(input.today ?? x.today());
        }
        if (
          input.minExpiresOn !== undefined &&
          input.minExpiresOn !== null &&
          facts.expiryKind !== "none"
        ) {
          conditions.push("(t.expires_on IS NULL OR t.expires_on >= ?)");
          params.push(input.minExpiresOn);
        }
        order = `${lotOrder(input.rule ?? facts.issueRule)}, ${order}`;
      }
    } else conditions.push("b.lot_key = ''");
    const candidates = x.all<{
      location_key: string;
      lot_key: string;
      quantity: number;
    }>(
      `SELECT b.location_key, b.lot_key, b.quantity FROM stock_balance b
       LEFT JOIN stock_lot t ON t.id = b.lot_key LEFT JOIN stock_location l ON l.id = b.location_key
       WHERE ${conditions.join(" AND ")} ORDER BY ${order}`,
      ...params,
      named ??
        catalog.policies.defaultLocation(input.variantId, input.warehouseId) ??
        ""
    );
    const parts: AllocationPart[] = [];
    let remaining = input.quantity as number;
    let onHand = 0;
    for (const candidate of candidates) {
      const locationId =
        candidate.location_key === "" ? null : candidate.location_key;
      const lotId = candidate.lot_key === "" ? null : candidate.lot_key;
      const key = allocationKey(input.variantId, locationId, lotId);
      const free = candidate.quantity - (taken.get(key) ?? 0);
      if (free <= 0) continue;
      onHand += free;
      if (remaining <= 0) continue;
      const take = Math.min(free, remaining);
      parts.push({ locationId, lotId, quantity: take as Qty4 });
      taken.set(key, (taken.get(key) ?? 0) + take);
      remaining -= take;
    }
    return { parts, missing: remaining as Qty4, onHand: onHand as Qty4 };
  };

export { createAllocate };
