import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Kurus, Price4, Qty4 } from "@handijitcom/decimal";
import type { ProductId, VariantId } from "@handijitcom/domain-product";
import { addDays, daysBetween } from "@handijitcom/date";

import { stockValue } from "@handijitcom/domain-stock";
import type {
  Cursor,
  LocationId,
  LotId,
  LotStatus,
  Movement,
  MovementQueryInput,
  StatusQueryInput,
  WarehouseId,
} from "@handijitcom/domain-stock";

import type { Internals } from "./context";
import { toMovement } from "./ledger";
import type { MovementRow } from "./ledger";

// The ledger's read side (stock extraction §4, §9): lists that walk an index in their own order
// and stop at the page (keyset, never OFFSET), and the figures the engine's reports start from.

/** One row of the stock status list. */
type StatusRow = {
  /** Where the next page starts when this is the last row. */
  cursor: Cursor;
  variantId: VariantId;
  productId: ProductId;
  warehouseId: WarehouseId | null;
  locationId: LocationId | null;
  lotId: LotId | null;
  expiresOn: string | null;
  quantity: Qty4;
  reserved: Qty4;
  available: Qty4;
  value: Kurus;
  /** The minimum the row is measured against (its warehouse's, or the sum over all). */
  minQty: Qty4 | null;
  isCritical: boolean;
};

/** One page of the stock status list. */
type StatusPage = { rows: StatusRow[]; next: Cursor | null };

/** The stock status list's counts. */
type StatusTotals = { total: number; quantity: Qty4; value: Kurus };

/** One movement of the movement list, with the running balance of a stock card. */
type MovementListRow = Movement & { cursor: Cursor; balanceAfter: Qty4 | null };

/** An item that has not been sold or consumed for a while. */
type SlowMover = {
  variantId: VariantId;
  productId: ProductId;
  onHand: Qty4;
  value: Kurus;
  lastOutDate: string | null;
  daysSinceOut: number | null;
  lastInDate: string | null;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;
const VISIBLE =
  "(w.virtual_kind IS NULL OR w.virtual_kind IN ('transit', 'custody'))";

const limitOf = (limit: number | undefined): number => {
  const value = limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT)
    throw new RangeError(
      `queries: limit is a whole number from 1 to ${String(MAX_LIMIT)}`
    );
  return value;
};

/** A variant's stock in one lot and warehouse. */
type LotStock = {
  lotId: LotId;
  lotNo: string;
  expiresOn: string | null;
  status: LotStatus;
  warehouseId: WarehouseId;
  quantity: Qty4;
  reserved: Qty4;
};

/** One day of the kept daily table. */
type DailyRow = {
  date: string;
  warehouseId: WarehouseId;
  variantId: VariantId;
  net: Qty4;
  issued: Qty4;
  consumed: Qty4;
};

/** The ledger's read side. */
type Queries = {
  readonly status: (input?: StatusQueryInput) => StatusPage;
  readonly totals: (input?: StatusQueryInput) => StatusTotals;
  readonly movements: (input?: MovementQueryInput) => {
    rows: MovementListRow[];
    next: Cursor | null;
  };
  readonly byLot: (
    variantId: VariantId,
    warehouseId?: WarehouseId | null
  ) => LotStock[];
  readonly daily: (input: {
    from: string;
    to: string;
    variantIds?: readonly VariantId[] | null;
    warehouseId?: WarehouseId | null;
  }) => DailyRow[];
  readonly slowMovers: (input: {
    days: number;
    today?: string;
    warehouseId?: WarehouseId | null;
  }) => SlowMover[];
};

const createQueries = (x: Internals): Queries => {
  /** The product conditions (search, group, never a service or labour card) over `p`. */
  const productFilter = (
    input: StatusQueryInput
  ): { where: string[]; params: SqlValue[] } => {
    const where = [
      "p.kind NOT IN ('service', 'labor')",
      "p.deleted_at IS NULL",
      "v.deleted_at IS NULL",
    ];
    const params: SqlValue[] = [];
    if (input.productIds !== undefined && input.productIds !== null) {
      where.push("p.id IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(input.productIds));
    }
    if (input.groupId !== undefined && input.groupId !== null) {
      where.push(
        "p.group_id IN (WITH RECURSIVE g(id) AS (SELECT ? UNION ALL SELECT ug.id FROM product_group ug JOIN g ON ug.parent_id = g.id) SELECT id FROM g)"
      );
      params.push(input.groupId);
    }
    return { where, params };
  };

  /**
   * The groups of the status list as one SELECT whose sort keys are never null: `k_*` the keys a
   * cursor carries, `q_*` the figures (`q_vsort` what a value sort walks, `q_min` the minimum).
   * The aliases are names no table has, so the WHERE (or HAVING) of a page may use them: the
   * filter and the cursor go into the same statement as the walk, which then stops at the page.
   */
  const groupsSql = (
    input: StatusQueryInput
  ): {
    sql: string;
    params: SqlValue[];
    next: "AND" | "HAVING";
    condition: string;
  } => {
    const filter = input.filter ?? "all";
    const groupBy = input.groupBy ?? "warehouse";
    const products = productFilter(input);
    const unmoved = filter === "all" || filter === "zero";
    const one = input.warehouseId !== undefined && input.warehouseId !== null;
    const warehouses = one
      ? "(?)"
      : `(SELECT w.id FROM stock_warehouse w WHERE ${VISIBLE})`;
    const warehouseParams: SqlValue[] = one
      ? [input.warehouseId as string]
      : [];
    // By name or code over the whole catalog, the products' own index is walked (as 1.x did) and
    // the walk stops at the page; a search, or an order by quantity, value or expiry, is the
    // planner's to choose.
    const sort = input.sort ?? "name";
    const walk =
      (sort === "name" || sort === "code") &&
      (input.productIds === undefined || input.productIds === null) &&
      filter !== "critical" &&
      filter !== "negative";
    const base = walk
      ? `FROM product_product p INDEXED BY ${sort === "code" ? "product_product_code_idx" : "product_product_name_sort_idx"}
         CROSS JOIN product_variant v INDEXED BY product_variant_product_idx ON v.product_id = p.id`
      : `FROM product_product p JOIN product_variant v ON v.product_id = p.id`;
    const inner = walk ? "CROSS JOIN" : "JOIN";
    const join = unmoved ? "LEFT JOIN" : inner;
    // A missing summary is zero only where a variant that never moved is a row; elsewhere the
    // bare column lets the planner walk the summary's own quantity or value index.
    const zero = (column: string): string =>
      unmoved ? `COALESCE(${column}, 0)` : column;
    const common = `p.id AS k_product, v.id AS k_variant, p.name_sort AS k_name, p.code_key AS k_code, v.sort AS k_sort`;
    const undated = `1 AS k_undated, '' AS k_expiry`;
    const where = products.where.join(" AND ");
    let sql: string;
    let params: SqlValue[];
    let next: "AND" | "HAVING" = "AND";
    if (groupBy === "variant" && !one) {
      sql = `SELECT ${common}, ${undated}, '' AS k_warehouse, '' AS k_location, '' AS k_lot,
               ${zero("s.visible_quantity")} AS q_quantity, ${zero("s.visible_reserved")} AS q_reserved,
               ${zero("s.visible_value")} AS q_vsort, ${zero("s.visible_value")} AS q_value,
               (SELECT SUM(min_qty) FROM stock_item_policy WHERE variant_id = v.id AND deleted_at IS NULL) AS q_min
             ${base} ${join} stock_item_total s ON s.variant_id = v.id
             WHERE ${where}`;
      params = [...products.params];
    } else if (groupBy === "variant" || groupBy === "warehouse") {
      const byWarehouse = groupBy === "warehouse";
      if (filter === "critical" && byWarehouse) {
        // Every warehouse setting with a minimum, whether the item ever moved there or not.
        sql = `SELECT ${common}, ${undated}, pol.warehouse_id AS k_warehouse, '' AS k_location, '' AS k_lot,
                 COALESCE(s.quantity, 0) AS q_quantity, COALESCE(s.reserved, 0) AS q_reserved,
                 COALESCE(s.value, 0) AS q_vsort, COALESCE(s.value, 0) AS q_value, pol.min_qty AS q_min
               ${base} JOIN stock_item_policy pol ON pol.variant_id = v.id AND pol.deleted_at IS NULL
                 AND pol.min_qty IS NOT NULL AND pol.warehouse_id IN ${warehouses}
               LEFT JOIN stock_summary s ON s.variant_id = pol.variant_id AND s.warehouse_id = pol.warehouse_id
               WHERE ${where}`;
        params = [...warehouseParams, ...products.params];
      } else {
        const keyWarehouse = byWarehouse
          ? "COALESCE(s.warehouse_id, '')"
          : "''";
        const minQty = byWarehouse
          ? "(SELECT min_qty FROM stock_item_policy WHERE variant_id = v.id AND warehouse_id = s.warehouse_id AND deleted_at IS NULL)"
          : `(SELECT SUM(min_qty) FROM stock_item_policy WHERE variant_id = v.id AND warehouse_id IN ${warehouses} AND deleted_at IS NULL)`;
        sql = `SELECT ${common}, ${undated}, ${keyWarehouse} AS k_warehouse, '' AS k_location, '' AS k_lot,
                 ${zero("s.quantity")} AS q_quantity, ${zero("s.reserved")} AS q_reserved,
                 ${zero("s.value")} AS q_vsort, ${zero("s.value")} AS q_value, ${minQty} AS q_min
               ${base} ${join} stock_summary s ON s.variant_id = v.id AND s.warehouse_id IN ${warehouses}
               WHERE ${where}`;
        params = [
          ...(byWarehouse ? [] : warehouseParams),
          ...warehouseParams,
          ...products.params,
        ];
      }
    } else {
      // By location, by lot, or both: the balances themselves, summed per key.
      const byLocation = groupBy === "location" || groupBy === "location_lot";
      const byLot = groupBy === "lot" || groupBy === "location_lot";
      sql = `SELECT ${common}, (t.expires_on IS NULL) AS k_undated, COALESCE(t.expires_on, '') AS k_expiry,
               COALESCE(b.warehouse_id, '') AS k_warehouse,
               ${byLocation ? "COALESCE(b.location_key, '')" : "''"} AS k_location,
               ${byLot ? "COALESCE(b.lot_key, '')" : "''"} AS k_lot,
               COALESCE(SUM(b.quantity), 0) AS q_quantity, COALESCE(SUM(b.reserved), 0) AS q_reserved,
               COALESCE(SUM(b.quantity), 0) * COALESCE(c.avg_cost, 0) AS q_vsort, NULL AS q_value,
               (SELECT min_qty FROM stock_item_policy WHERE variant_id = v.id AND warehouse_id = b.warehouse_id AND deleted_at IS NULL) AS q_min
             ${base} ${join} stock_balance b ON b.variant_id = v.id AND b.warehouse_id IN ${warehouses}
             LEFT JOIN stock_item_cost c ON c.variant_id = v.id
             LEFT JOIN stock_lot t ON t.id = ${byLot ? "b.lot_key" : "NULL"}
             WHERE ${where}
             GROUP BY ${sort === "code" ? "p.code_key" : "p.name_sort"}, p.id, v.sort, v.id, k_warehouse, k_location, k_lot`;
      params = [...warehouseParams, ...products.params];
      next = "HAVING";
    }
    const condition =
      filter === "in_stock"
        ? "q_quantity > 0"
        : filter === "negative"
          ? "q_quantity < 0"
          : filter === "zero"
            ? "q_quantity = 0"
            : filter === "critical"
              ? "q_min IS NOT NULL AND q_quantity < q_min"
              : "1";
    return { sql, params, next, condition };
  };

  /** The sort keys of a status order, the last ones the row's own key. */
  const statusKeys = (input: StatusQueryInput): string[] => {
    const tail = ["k_variant", "k_warehouse", "k_location", "k_lot"];
    const byName = ["k_name", "k_product", "k_sort", ...tail];
    switch (input.sort ?? "name") {
      case "quantity":
        return ["q_quantity", ...tail];
      case "value":
        return ["q_vsort", ...tail];
      case "code":
        return ["k_code", "k_product", "k_sort", ...tail];
      case "expiry":
        return input.groupBy === "lot" || input.groupBy === "location_lot"
          ? [
              "k_undated",
              "k_expiry",
              "k_lot",
              "k_variant",
              "k_warehouse",
              "k_location",
            ]
          : byName;
      default:
        return byName;
    }
  };

  /** A variant's average cost now (0 before its first movement). */
  const averageOf = (variantId: string): Price4 =>
    (x.get<{ avg_cost: number }>(
      "SELECT avg_cost FROM stock_item_cost WHERE variant_id = ?",
      variantId
    )?.avg_cost ?? 0) as Price4;

  type GroupRow = {
    k_product: string;
    k_variant: string;
    k_warehouse: string;
    k_location: string;
    k_lot: string;
    q_quantity: number;
    q_reserved: number;
    q_value: number | null;
    q_min: number | null;
  };

  /**
   * The stock status list ("where is it and how many") at any volume: one page of groups in the
   * order asked, from the summaries the ledger keeps (by variant, by warehouse) or from the
   * balances (by location, by lot), the filter and the cursor in the walk itself (keyset, no
   * OFFSET). With `all` and `zero`, a variant that never moved is a row of zeros. Service cards
   * have no stock.
   */
  const status = (input: StatusQueryInput = {}): StatusPage => {
    const limit = limitOf(input.limit);
    const keys = statusKeys(input);
    const descending = input.direction === "desc";
    const { sql, params, next, condition } = groupsSql(input);
    const values: SqlValue[] = [...params];
    let keyset = "";
    if (input.after !== undefined && input.after !== null) {
      if (input.after.length !== keys.length)
        throw new TypeError(
          `queries: a cursor of ${String(keys.length)} keys was expected`
        );
      keyset = ` AND (${keys.join(", ")}) ${descending ? "<" : ">"} (${keys.map(() => "?").join(", ")})`;
      values.push(...input.after);
    }
    const rows = x.all<GroupRow & Record<string, string | number>>(
      `${sql} ${next} ${condition}${keyset}
       ORDER BY ${keys.map((key) => `${key} ${descending ? "DESC" : "ASC"}`).join(", ")} LIMIT ?`,
      ...values,
      limit + 1
    );
    const more = rows.length > limit;
    const shown = rows.slice(0, limit);
    const lots = new Map(
      x
        .all<{ id: string; expires_on: string | null }>(
          "SELECT id, expires_on FROM stock_lot WHERE id IN (SELECT value FROM json_each(?))",
          JSON.stringify([
            ...new Set(shown.map((row) => row.k_lot).filter((id) => id !== "")),
          ])
        )
        .map((row) => [row.id, row.expires_on])
    );
    const result = shown.map((row): StatusRow => ({
      cursor: keys.map((key) => row[key] as string | number),
      variantId: row.k_variant,
      productId: row.k_product,
      warehouseId: row.k_warehouse === "" ? null : row.k_warehouse,
      locationId: row.k_location === "" ? null : row.k_location,
      lotId: row.k_lot === "" ? null : row.k_lot,
      expiresOn: row.k_lot === "" ? null : (lots.get(row.k_lot) ?? null),
      quantity: row.q_quantity as Qty4,
      reserved: row.q_reserved as Qty4,
      available: (row.q_quantity - row.q_reserved) as Qty4,
      value:
        row.q_value === null
          ? stockValue(row.q_quantity as Qty4, averageOf(row.k_variant))
          : (row.q_value as Kurus),
      minQty: row.q_min as Qty4 | null,
      isCritical: row.q_min !== null && row.q_quantity < row.q_min,
    }));
    return {
      rows: result,
      next: more
        ? (result[result.length - 1] as { cursor: Cursor }).cursor
        : null,
    };
  };

  /** How many rows the status list has, with their quantity and value. */
  const totals = (input: StatusQueryInput = {}): StatusTotals => {
    const { sql, params, next, condition } = groupsSql(input);
    const rows = x.all<GroupRow>(`${sql} ${next} ${condition}`, ...params);
    let quantity = 0;
    let value = 0;
    const averages = new Map<string, Price4>();
    for (const row of rows) {
      quantity += row.q_quantity;
      if (row.q_value !== null) value += row.q_value;
      else {
        if (!averages.has(row.k_variant))
          averages.set(row.k_variant, averageOf(row.k_variant));
        value += stockValue(
          row.q_quantity as Qty4,
          averages.get(row.k_variant) as Price4
        );
      }
    }
    return {
      total: rows.length,
      quantity: quantity as Qty4,
      value: value as Kurus,
    };
  };

  /**
   * The movements, newest first, filtered by variant or product, warehouse, kind and day range.
   * Without a warehouse the virtual warehouses' side is left out (their moves are bookkeeping).
   * For one variant in one warehouse (a stock card) each row carries the balance after it.
   */
  const movements = (
    input: MovementQueryInput = {}
  ): { rows: MovementListRow[]; next: Cursor | null } => {
    const limit = limitOf(input.limit);
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (input.variantId !== undefined && input.variantId !== null) {
      where.push("m.variant_id = ?");
      params.push(input.variantId);
    } else if (input.productId !== undefined && input.productId !== null) {
      where.push(
        "m.variant_id IN (SELECT id FROM product_variant WHERE product_id = ?)"
      );
      params.push(input.productId);
    }
    if (input.warehouseId !== undefined && input.warehouseId !== null) {
      where.push("m.warehouse_id = ?");
      params.push(input.warehouseId);
    } else
      where.push(
        "m.warehouse_id NOT IN (SELECT id FROM stock_warehouse WHERE virtual_kind IS NOT NULL)"
      );
    if (input.kind !== undefined && input.kind !== null) {
      where.push("m.kind = ?");
      params.push(input.kind);
    }
    if (input.from !== undefined && input.from !== null) {
      where.push("m.date >= ?");
      params.push(input.from);
    }
    if (input.to !== undefined && input.to !== null) {
      where.push("m.date <= ?");
      params.push(input.to);
    }
    if (input.after !== undefined && input.after !== null) {
      if (input.after.length !== 2)
        throw new TypeError(
          "queries.movements: a cursor of 2 keys was expected"
        );
      where.push("(m.created_at, m.id) < (?, ?)");
      params.push(...input.after);
    }
    const rows = x.all<MovementRow>(
      `SELECT m.* FROM stock_movement m WHERE ${where.join(" AND ")}
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
      ...params,
      limit + 1
    );
    const more = rows.length > limit;
    const shown = rows.slice(0, limit);
    let running: number | null = null;
    const newest = shown[0];
    if (
      newest !== undefined &&
      input.variantId !== undefined &&
      input.variantId !== null &&
      input.warehouseId !== undefined &&
      input.warehouseId !== null
    )
      running = (
        x.get<{ q: number }>(
          `SELECT COALESCE(SUM(direction * quantity), 0) AS q FROM stock_movement
           WHERE variant_id = ? AND warehouse_id = ? AND (created_at < ? OR (created_at = ? AND id <= ?))`,
          input.variantId,
          input.warehouseId,
          newest.created_at,
          newest.created_at,
          newest.id
        ) as { q: number }
      ).q;
    const result = shown.map((row): MovementListRow => {
      const after = running;
      if (running !== null) running -= row.direction * row.quantity;
      return {
        ...toMovement(row),
        cursor: [row.created_at, row.id],
        balanceAfter: after as Qty4 | null,
      };
    });
    return {
      rows: result,
      next: more
        ? (result[result.length - 1] as { cursor: Cursor }).cursor
        : null,
    };
  };

  /** A variant's stock by lot (in one warehouse, or all), the first to expire first. */
  const byLot = (
    variantId: VariantId,
    warehouseId: WarehouseId | null = null
  ): LotStock[] =>
    x
      .all<{
        lot_id: string;
        lot_no: string;
        expires_on: string | null;
        status: LotStatus;
        warehouse_id: string;
        quantity: number;
        reserved: number;
      }>(
        `SELECT b.lot_key AS lot_id, t.lot_no, t.expires_on, t.status, b.warehouse_id,
                SUM(b.quantity) AS quantity, SUM(b.reserved) AS reserved
         FROM stock_balance b JOIN stock_lot t ON t.id = b.lot_key
         WHERE b.variant_id = ? AND b.lot_key <> '' ${warehouseId === null ? "" : "AND b.warehouse_id = ?"}
         GROUP BY b.lot_key, b.warehouse_id HAVING SUM(b.quantity) <> 0
         ORDER BY t.expires_on IS NULL, t.expires_on, t.first_in, t.lot_no, b.warehouse_id`,
        variantId,
        ...(warehouseId === null ? [] : [warehouseId])
      )
      .map((row) => ({
        lotId: row.lot_id,
        lotNo: row.lot_no,
        expiresOn: row.expires_on,
        status: row.status,
        warehouseId: row.warehouse_id,
        quantity: row.quantity as Qty4,
        reserved: row.reserved as Qty4,
      }));

  /** The ledger per day (from the kept daily table) over a range, for variants and a warehouse. */
  const daily = (input: {
    from: string;
    to: string;
    variantIds?: readonly VariantId[] | null;
    warehouseId?: WarehouseId | null;
  }): DailyRow[] => {
    const where = ["date >= ?", "date <= ?"];
    const params: SqlValue[] = [input.from, input.to];
    if (input.variantIds !== undefined && input.variantIds !== null) {
      where.push("variant_id IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(input.variantIds));
    }
    if (input.warehouseId !== undefined && input.warehouseId !== null) {
      where.push("warehouse_id = ?");
      params.push(input.warehouseId);
    }
    return x
      .all<{
        date: string;
        warehouse_id: string;
        variant_id: string;
        net: number;
        issued: number;
        consumed: number;
      }>(
        `SELECT date, warehouse_id, variant_id, net, issued, consumed FROM stock_daily
         WHERE ${where.join(" AND ")} ORDER BY date, warehouse_id, variant_id`,
        ...params
      )
      .map((row) => ({
        date: row.date,
        warehouseId: row.warehouse_id,
        variantId: row.variant_id,
        net: row.net as Qty4,
        issued: row.issued as Qty4,
        consumed: row.consumed as Qty4,
      }));
  };

  /**
   * Items in stock with no sale or consumption for `days` days (or never), in the real
   * warehouses or one: the last outflow is that warehouse's own (a consumption counts for the
   * warehouse the goods left), and a reversed movement or a reversal never counts. The least
   * recently sold first, then the most valuable.
   */
  const slowMovers = (input: {
    days: number;
    today?: string;
    warehouseId?: WarehouseId | null;
  }): SlowMover[] => {
    const day = input.today ?? x.today();
    const cutoff = addDays(day, -input.days);
    const filtered =
      input.warehouseId !== undefined && input.warehouseId !== null;
    const scope = filtered ? "w.id = ?" : "w.virtual_kind IS NULL";
    const standing =
      "m.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)";
    const outScope = filtered
      ? "AND ((m.kind = 'issue' AND m.warehouse_id = ?) OR (m.kind = 'consumption' AND m.attributed_warehouse_id = ?))"
      : "";
    const inScope = filtered ? "AND m.warehouse_id = ?" : "";
    const scoped: SqlValue[] = filtered ? [input.warehouseId as string] : [];
    const rows = x.all<{
      variant_id: string;
      product_id: string;
      quantity: number;
      avg_cost: number;
      last_out: string | null;
      last_in: string | null;
    }>(
      `WITH h AS (SELECT s.variant_id, SUM(s.quantity) AS q FROM stock_summary s JOIN stock_warehouse w ON w.id = s.warehouse_id
                  WHERE ${scope} GROUP BY s.variant_id HAVING q > 0),
            o AS (SELECT m.variant_id, MAX(m.date) AS d FROM stock_movement m
                  WHERE m.kind IN ('issue', 'consumption') AND m.direction = -1 AND m.variant_id IN (SELECT variant_id FROM h)
                    AND ${standing} ${outScope} GROUP BY m.variant_id),
            i AS (SELECT m.variant_id, MAX(m.date) AS d FROM stock_movement m
                  WHERE m.kind IN ('receipt', 'opening') AND m.direction = 1 AND m.variant_id IN (SELECT variant_id FROM h)
                    AND ${standing} ${inScope} GROUP BY m.variant_id)
       SELECT h.variant_id, v.product_id, h.q AS quantity, COALESCE(c.avg_cost, 0) AS avg_cost, o.d AS last_out, i.d AS last_in
       FROM h JOIN product_variant v ON v.id = h.variant_id JOIN product_product p ON p.id = v.product_id
       LEFT JOIN stock_item_cost c ON c.variant_id = h.variant_id
       LEFT JOIN o ON o.variant_id = h.variant_id LEFT JOIN i ON i.variant_id = h.variant_id
       WHERE (o.d IS NULL OR o.d < ?) AND p.kind NOT IN ('service', 'labor')
       ORDER BY o.d IS NOT NULL, o.d, h.q * COALESCE(c.avg_cost, 0) DESC, p.name_sort, h.variant_id`,
      ...scoped,
      ...(filtered
        ? [input.warehouseId as string, input.warehouseId as string]
        : []),
      ...scoped,
      cutoff
    );
    return rows.map((row) => ({
      variantId: row.variant_id,
      productId: row.product_id,
      onHand: row.quantity as Qty4,
      value: stockValue(row.quantity as Qty4, row.avg_cost as Price4),
      lastOutDate: row.last_out,
      daysSinceOut:
        row.last_out === null ? null : daysBetween(row.last_out, day),
      lastInDate: row.last_in,
    }));
  };

  return { status, totals, movements, byLot, daily, slowMovers };
};

export { createQueries };
export type {
  MovementListRow,
  Queries,
  SlowMover,
  StatusPage,
  StatusRow,
  StatusTotals,
};
