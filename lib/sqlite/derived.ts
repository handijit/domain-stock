import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Price4, Qty4 } from "@handijitcom/decimal";

import { stockValue } from "@handijitcom/domain-stock";
import type { SerialStatus, VerifyResult } from "@handijitcom/domain-stock";

import type { Internals } from "./context";

// The derived tables (stock extraction §3.2, SÇ10, SÇ11, SÇ14): kept by the ledger in the
// movement's own transaction, and built again from the ledger at will. Both paths use the same
// rules, so a rebuild gives back exactly the rows the ledger kept:
//
// - `stock_balance`: one row per key (variant, warehouse, location, lot) any movement touched, and
//   per (variant, warehouse) an open reservation holds (location and lot `''`): on hand and
//   reserved. A reservation-only row with nothing left goes.
// - `stock_summary`: a variant's balances in one warehouse summed; its value is
//   `round(quantity × average / 10⁶)` (`stockValue`), at the variant's average now.
// - `stock_item_total`: a variant's summary rows summed over the real warehouses and over the
//   visible ones (real, transit, custody); values are the sums of the rows' values.
// - `stock_daily`: per business day, warehouse and variant, the net change, what sales took out
//   (net of their reversals) and what custody consumed from the warehouse the goods left.
// - `stock_item_cost`: the variant's last movement's `avg_cost_after`.
// - `stock_serial_state`: where a serial number's movements leave it, unless a state recorded
//   after its last movement says otherwise.

/** The warehouse classes of `stock_item_total` (1.x `REAL_WAREHOUSE`, `VISIBLE_WAREHOUSE`). */
const REAL_WAREHOUSE = "w.virtual_kind IS NULL";
const VISIBLE_WAREHOUSE =
  "(w.virtual_kind IS NULL OR w.virtual_kind IN ('transit', 'custody'))";

/** A key's balance from the ledger (before `GROUP BY 1, 2, 3, 4`). */
const BALANCE_SELECT = `SELECT variant_id, warehouse_id, COALESCE(location_id, '') AS location_key,
  COALESCE(lot_id, '') AS lot_key, SUM(direction * quantity) AS quantity, 0 AS reserved
  FROM stock_movement WHERE true`;

/** The reserved figures of the open reservations (before `GROUP BY 1, 2`). */
const RESERVED_SELECT = `SELECT variant_id, warehouse_id, '' AS location_key, '' AS lot_key, 0 AS quantity,
  SUM(quantity) AS reserved FROM stock_reservation WHERE released_at IS NULL AND deleted_at IS NULL`;

/** The columns `TOTALS_SELECT` fills. */
const TOTALS_COLUMNS =
  "(variant_id, product_id, quantity, reserved, value, visible_quantity, visible_reserved, visible_value)";

/** `stock_item_total`'s rows from the summaries (before `WHERE …` and `GROUP BY s.variant_id`). */
const TOTALS_SELECT = `SELECT s.variant_id, v.product_id,
  SUM(CASE WHEN ${REAL_WAREHOUSE} THEN s.quantity ELSE 0 END),
  SUM(CASE WHEN ${REAL_WAREHOUSE} THEN s.reserved ELSE 0 END),
  SUM(CASE WHEN ${REAL_WAREHOUSE} THEN s.value ELSE 0 END),
  SUM(CASE WHEN ${VISIBLE_WAREHOUSE} THEN s.quantity ELSE 0 END),
  SUM(CASE WHEN ${VISIBLE_WAREHOUSE} THEN s.reserved ELSE 0 END),
  SUM(CASE WHEN ${VISIBLE_WAREHOUSE} THEN s.value ELSE 0 END)
  FROM stock_summary s JOIN stock_warehouse w ON w.id = s.warehouse_id JOIN product_variant v ON v.id = s.variant_id`;

/** Each variant's last `avg_cost_after` in ledger order. */
const costSelect = (variantIds: readonly string[] | null): string =>
  `SELECT variant_id, avg_cost_after FROM (
     SELECT variant_id, avg_cost_after,
            ROW_NUMBER() OVER (PARTITION BY variant_id ORDER BY created_at DESC, id DESC) AS position
     FROM stock_movement WHERE true ${variantIds === null ? "" : "AND variant_id IN (SELECT value FROM json_each(?))"})
   WHERE position = 1`;

/** The days from the ledger: net, what sales took, what custody consumed. */
const dailySelect = (variantIds: readonly string[] | null): string => {
  const only =
    variantIds === null
      ? ""
      : "AND variant_id IN (SELECT value FROM json_each(?))";
  return `SELECT date, warehouse_id, variant_id, SUM(net), SUM(issued), SUM(consumed) FROM (
     SELECT date, warehouse_id, variant_id, direction * quantity AS net,
            CASE WHEN kind = 'issue' THEN -direction * quantity ELSE 0 END AS issued, 0 AS consumed
     FROM stock_movement WHERE true ${only}
     UNION ALL
     SELECT date, attributed_warehouse_id, variant_id, 0, 0, -direction * quantity
     FROM stock_movement WHERE kind = 'consumption' AND attributed_warehouse_id IS NOT NULL ${only})
   GROUP BY 1, 2, 3`;
};

/** Where a serial number is. */
type SerialPlace = {
  status: SerialStatus;
  warehouse_id: string | null;
  location_id: string | null;
};

/** The derived tables' keeping, rebuild and check. */
type Derived = {
  readonly virtualKind: (warehouseId: string) => string | null;
  readonly averageCost: (variantId: string) => Price4;
  readonly afterMovement: (movement: KeptMovement) => void;
  readonly afterReservation: (variantId: string, warehouseId: string) => void;
  readonly settleSerial: (serialId: string) => void;
  readonly rebuild: (variantIds?: readonly string[] | null) => void;
  readonly verify: (repair: boolean) => VerifyResult;
};

/** What a movement brings to the derived tables. */
type KeptMovement = {
  variant_id: string;
  warehouse_id: string;
  location_id: string | null;
  lot_id: string | null;
  serial_id: string | null;
  direction: number;
  quantity: number;
  kind: string;
  date: string;
  avg_cost_after: number;
  attributed_warehouse_id: string | null;
};

const createDerived = (x: Internals): Derived => {
  const { db } = x;
  const virtualKinds = new Map<string, string | null>();

  /** A warehouse's virtual kind (null for a real one); a warehouse never changes it. */
  const virtualKind = (warehouseId: string): string | null => {
    if (!virtualKinds.has(warehouseId))
      virtualKinds.set(
        warehouseId,
        x.get<{ virtual_kind: string | null }>(
          "SELECT virtual_kind FROM stock_warehouse WHERE id = ?",
          warehouseId
        )?.virtual_kind ?? null
      );
    return virtualKinds.get(warehouseId) as string | null;
  };

  /** A variant's average cost now (0 before its first movement). */
  const averageCost = (variantId: string): Price4 =>
    (x.get<{ avg_cost: number }>(
      "SELECT avg_cost FROM stock_item_cost WHERE variant_id = ?",
      variantId
    )?.avg_cost ?? 0) as Price4;

  // ------------------------------------------------------------------ the kept path ---

  const upsertBalance = db.prepare(
    `INSERT INTO stock_balance (variant_id, warehouse_id, location_key, lot_key, quantity, reserved)
     VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT (variant_id, warehouse_id, location_key, lot_key) DO UPDATE SET quantity = quantity + excluded.quantity`
  );
  const summaryOf = db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(quantity), 0) AS q, COALESCE(SUM(reserved), 0) AS r
     FROM stock_balance WHERE variant_id = ? AND warehouse_id = ?`
  );
  const upsertSummary = db.prepare(
    `INSERT INTO stock_summary (variant_id, warehouse_id, quantity, reserved, value) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT (variant_id, warehouse_id) DO UPDATE SET quantity = excluded.quantity, reserved = excluded.reserved`
  );
  const deleteSummary = db.prepare(
    "DELETE FROM stock_summary WHERE variant_id = ? AND warehouse_id = ?"
  );
  const summaryRows = db.prepare(
    "SELECT warehouse_id, quantity, value FROM stock_summary WHERE variant_id = ?"
  );
  const setValue = db.prepare(
    "UPDATE stock_summary SET value = ? WHERE variant_id = ? AND warehouse_id = ?"
  );
  const setCost = db.prepare(
    `INSERT INTO stock_item_cost (variant_id, avg_cost) VALUES (?, ?)
     ON CONFLICT (variant_id) DO UPDATE SET avg_cost = excluded.avg_cost`
  );
  const deleteTotal = db.prepare(
    "DELETE FROM stock_item_total WHERE variant_id = ?"
  );
  const addDay = db.prepare(
    `INSERT INTO stock_daily (date, warehouse_id, variant_id, net, issued, consumed) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (date, warehouse_id, variant_id) DO UPDATE SET net = net + excluded.net,
       issued = issued + excluded.issued, consumed = consumed + excluded.consumed`
  );

  /** A (variant, warehouse) summary row from its balances; gone when it has none. */
  const refreshSummary = (variantId: string, warehouseId: string): void => {
    const sums = summaryOf.get(variantId, warehouseId) as {
      n: number;
      q: number;
      r: number;
    };
    if (sums.n === 0) deleteSummary.run(variantId, warehouseId);
    else upsertSummary.run(variantId, warehouseId, sums.q, sums.r);
  };

  /** Every summary row of a variant valued at its average now, and its totals. */
  const revalue = (variantId: string): void => {
    const average = averageCost(variantId);
    for (const row of summaryRows.all(variantId) as {
      warehouse_id: string;
      quantity: number;
      value: number;
    }[]) {
      const value = stockValue(row.quantity as Qty4, average);
      if (value !== row.value) setValue.run(value, variantId, row.warehouse_id);
    }
    deleteTotal.run(variantId);
    db.prepare(
      `INSERT INTO stock_item_total ${TOTALS_COLUMNS} ${TOTALS_SELECT} WHERE s.variant_id = ? GROUP BY s.variant_id`
    ).run(variantId);
  };

  /**
   * What a movement changes, in its transaction: its key's balance, its warehouse's summary, the
   * variant's average and values, its day.
   */
  const afterMovement = (movement: KeptMovement): void => {
    const signed = movement.direction * movement.quantity;
    upsertBalance.run(
      movement.variant_id,
      movement.warehouse_id,
      movement.location_id ?? "",
      movement.lot_id ?? "",
      signed
    );
    refreshSummary(movement.variant_id, movement.warehouse_id);
    setCost.run(movement.variant_id, movement.avg_cost_after);
    revalue(movement.variant_id);
    addDay.run(
      movement.date,
      movement.warehouse_id,
      movement.variant_id,
      signed,
      movement.kind === "issue" ? -signed : 0,
      0
    );
    // Consumption happens in the custody warehouse; it belongs to the warehouse the goods left.
    if (
      movement.kind === "consumption" &&
      movement.attributed_warehouse_id !== null
    )
      addDay.run(
        movement.date,
        movement.attributed_warehouse_id,
        movement.variant_id,
        0,
        0,
        -signed
      );
    if (movement.serial_id !== null) settleSerial(movement.serial_id);
  };

  /** The reserved figure of a (variant, warehouse) from its open reservations. */
  const afterReservation = (variantId: string, warehouseId: string): void => {
    const reserved = (
      x.get<{ r: number }>(
        `SELECT COALESCE(SUM(quantity), 0) AS r FROM stock_reservation
         WHERE variant_id = ? AND warehouse_id = ? AND quantity > 0 AND released_at IS NULL
           AND deleted_at IS NULL`,
        variantId,
        warehouseId
      ) as { r: number }
    ).r;
    x.run(
      `INSERT INTO stock_balance (variant_id, warehouse_id, location_key, lot_key, quantity, reserved)
       VALUES (?, ?, '', '', 0, ?)
       ON CONFLICT (variant_id, warehouse_id, location_key, lot_key) DO UPDATE SET reserved = excluded.reserved`,
      variantId,
      warehouseId,
      reserved
    );
    // A row no movement touched and nothing holds is not a key of the ledger.
    x.run(
      `DELETE FROM stock_balance WHERE variant_id = ?1 AND warehouse_id = ?2 AND location_key = '' AND lot_key = ''
         AND reserved = 0 AND NOT EXISTS (SELECT 1 FROM stock_movement WHERE variant_id = ?1 AND warehouse_id = ?2
           AND location_id IS NULL AND lot_id IS NULL)`,
      variantId,
      warehouseId
    );
    refreshSummary(variantId, warehouseId);
    revalue(variantId);
  };

  // ------------------------------------------------------------------- serial numbers ---

  /**
   * Where a serial number is now: its last recorded state, or what its movements say. Asked only
   * of a serial number that moved or has a recorded state.
   */
  const serialPlace = (serialId: string): SerialPlace => {
    const last = x.get<{ created_at: string }>(
      `SELECT created_at FROM stock_movement WHERE serial_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
      serialId
    );
    const event = x.get<SerialPlace & { created_at: string }>(
      `SELECT status, warehouse_id, location_id, created_at FROM stock_serial_event
       WHERE serial_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
      serialId
    );
    if (
      event !== undefined &&
      (last === undefined || event.created_at > last.created_at)
    )
      return {
        status: event.status,
        warehouse_id: event.warehouse_id,
        location_id: event.location_id,
      };
    // In stock (or in custody) in the one place it nets to, outside the scrap warehouse.
    const place = x.get<{
      warehouse_id: string;
      location_id: string | null;
      virtual_kind: string | null;
    }>(
      `SELECT m.warehouse_id, m.location_id, w.virtual_kind FROM stock_movement m
       JOIN stock_warehouse w ON w.id = m.warehouse_id
       WHERE m.serial_id = ? AND COALESCE(w.virtual_kind, '') <> 'scrap'
       GROUP BY m.warehouse_id, COALESCE(m.location_id, '') HAVING SUM(m.direction * m.quantity) > 0
       ORDER BY m.warehouse_id, COALESCE(m.location_id, '') LIMIT 1`,
      serialId
    );
    if (place !== undefined) {
      const custody = place.virtual_kind === "custody";
      return {
        status: custody ? "in_custody" : "in_stock",
        warehouse_id: place.warehouse_id,
        location_id: custody ? null : place.location_id,
      };
    }
    // Gone: scrapped (its last standing inflow went into the scrap warehouse), sold, sent back
    // to its supplier, or else lost (the record stays for the ledger's sake).
    const scrapped = x.get<{ warehouse_id: string }>(
      `SELECT m.warehouse_id FROM stock_movement m
       WHERE m.serial_id = ? AND m.direction = 1 AND m.reverses_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)
         AND m.warehouse_id IN (SELECT id FROM stock_warehouse WHERE virtual_kind = 'scrap')
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
      serialId
    );
    if (scrapped !== undefined)
      return {
        status: "scrapped",
        warehouse_id: scrapped.warehouse_id,
        location_id: null,
      };
    const gone = x.get<{ kind: string }>(
      `SELECT m.kind FROM stock_movement m
       WHERE m.serial_id = ? AND m.direction = -1 AND m.kind IN ('issue', 'purchase_return') AND m.reverses_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
      serialId
    );
    return {
      status:
        gone?.kind === "issue"
          ? "sold"
          : gone?.kind === "purchase_return"
            ? "returned"
            : "lost",
      warehouse_id: null,
      location_id: null,
    };
  };

  /**
   * Writes where a serial number is now into `stock_serial_state`: called for a serial that moved
   * or has a recorded state, so it is somewhere (or gone some way).
   */
  const settleSerial = (serialId: string): void => {
    const place = serialPlace(serialId);
    x.run(
      `INSERT INTO stock_serial_state (serial_id, status, warehouse_id, location_id) VALUES (?, ?, ?, ?)
       ON CONFLICT (serial_id) DO UPDATE SET status = excluded.status, warehouse_id = excluded.warehouse_id,
         location_id = excluded.location_id`,
      serialId,
      place.status,
      place.warehouse_id,
      place.location_id
    );
  };

  // -------------------------------------------------------------------- the rebuild ---

  /** Narrows a query to the variants given (`?` takes their JSON), or to all. */
  const scoped = (
    column: string,
    variantIds: readonly string[] | null
  ): string =>
    variantIds === null
      ? ""
      : `AND ${column} IN (SELECT value FROM json_each(?))`;
  const paramsOf = (variantIds: readonly string[] | null): SqlValue[] =>
    variantIds === null ? [] : [JSON.stringify(variantIds)];

  /** Every summary row of the variants given (or all) valued at the variant's average now. */
  const valueAll = (variantIds: readonly string[] | null): void => {
    const rows = x.all<{
      variant_id: string;
      warehouse_id: string;
      quantity: number;
      avg_cost: number;
    }>(
      `SELECT s.variant_id, s.warehouse_id, s.quantity, COALESCE(c.avg_cost, 0) AS avg_cost
       FROM stock_summary s LEFT JOIN stock_item_cost c ON c.variant_id = s.variant_id
       WHERE true ${scoped("s.variant_id", variantIds)}`,
      ...paramsOf(variantIds)
    );
    for (const row of rows)
      setValue.run(
        stockValue(row.quantity as Qty4, row.avg_cost as Price4),
        row.variant_id,
        row.warehouse_id
      );
  };

  /** The serial numbers of the variants (or all) that moved or have a recorded state. */
  const serialsOf = (variantIds: readonly string[] | null): string[] =>
    x
      .all<{ id: string }>(
        `SELECT s.id FROM stock_serial s WHERE (EXISTS (SELECT 1 FROM stock_movement m WHERE m.serial_id = s.id)
           OR EXISTS (SELECT 1 FROM stock_serial_event e WHERE e.serial_id = s.id))
           ${scoped("s.variant_id", variantIds)}
         ORDER BY s.id`,
        ...paramsOf(variantIds)
      )
      .map((row) => row.id);

  /**
   * Builds every derived table again from the ledger (data contract §11.6 `stock.rebuild`): for
   * the variants given, or all of them. Runs in the context's transaction.
   */
  const rebuild = (variantIds: readonly string[] | null = null): void => {
    x.data.transaction(() => {
      const where = scoped("variant_id", variantIds);
      const params = paramsOf(variantIds);
      db.prepare(`DELETE FROM stock_balance WHERE true ${where}`).run(
        ...params
      );
      db.prepare(`DELETE FROM stock_summary WHERE true ${where}`).run(
        ...params
      );
      db.prepare(`DELETE FROM stock_item_total WHERE true ${where}`).run(
        ...params
      );
      db.prepare(`DELETE FROM stock_daily WHERE true ${where}`).run(...params);
      db.prepare(`DELETE FROM stock_item_cost WHERE true ${where}`).run(
        ...params
      );
      db.prepare(
        `INSERT INTO stock_balance (variant_id, warehouse_id, location_key, lot_key, quantity, reserved)
         ${BALANCE_SELECT} ${scoped("variant_id", variantIds)} GROUP BY 1, 2, 3, 4`
      ).run(...params);
      db.prepare(
        `INSERT INTO stock_balance (variant_id, warehouse_id, location_key, lot_key, quantity, reserved)
         ${RESERVED_SELECT} ${scoped("variant_id", variantIds)} GROUP BY 1, 2 HAVING SUM(quantity) > 0
         ON CONFLICT (variant_id, warehouse_id, location_key, lot_key) DO UPDATE SET reserved = excluded.reserved`
      ).run(...params);
      db.prepare(
        `INSERT INTO stock_item_cost (variant_id, avg_cost) ${costSelect(variantIds)}`
      ).run(...params);
      db.prepare(
        `INSERT INTO stock_summary (variant_id, warehouse_id, quantity, reserved, value)
         SELECT variant_id, warehouse_id, SUM(quantity), SUM(reserved), 0 FROM stock_balance
         WHERE true ${where} GROUP BY 1, 2`
      ).run(...params);
      valueAll(variantIds);
      db.prepare(
        `INSERT INTO stock_item_total ${TOTALS_COLUMNS} ${TOTALS_SELECT} WHERE true ${scoped("s.variant_id", variantIds)} GROUP BY s.variant_id`
      ).run(...params);
      db.prepare(
        `INSERT INTO stock_daily (date, warehouse_id, variant_id, net, issued, consumed) ${dailySelect(variantIds)}`
      ).run(...params, ...params);
      if (variantIds === null) db.exec("DELETE FROM stock_serial_state");
      else
        x.run(
          `DELETE FROM stock_serial_state WHERE serial_id IN (SELECT id FROM stock_serial
             WHERE variant_id IN (SELECT value FROM json_each(?)))`,
          JSON.stringify(variantIds)
        );
      for (const serialId of serialsOf(variantIds)) settleSerial(serialId);
    });
  };

  /** The rows of `expected` the table lacks, and the table's rows `expected` lacks. */
  const differenceCount = (expected: string, actual: string): number => {
    const count = (sql: string): number =>
      (x.get<{ n: number }>(sql) as { n: number }).n;
    return (
      count(`SELECT COUNT(*) AS n FROM (${expected} EXCEPT ${actual})`) +
      count(`SELECT COUNT(*) AS n FROM (${actual} EXCEPT ${expected})`)
    );
  };

  /**
   * Compares every derived table with what the ledger gives (read only: each table against the
   * same SELECT a rebuild writes); with `repair`, rebuilds them. The ledger is the truth: a
   * balance or a summary is only a sum kept at hand.
   */
  const verify = (repair: boolean): VerifyResult => {
    let differences = differenceCount(
      `SELECT variant_id, warehouse_id, location_key, lot_key, SUM(quantity) AS quantity, SUM(reserved) AS reserved FROM (
         ${BALANCE_SELECT} GROUP BY 1, 2, 3, 4
         UNION ALL ${RESERVED_SELECT} GROUP BY 1, 2 HAVING SUM(quantity) > 0)
       GROUP BY 1, 2, 3, 4`,
      "SELECT variant_id, warehouse_id, location_key, lot_key, quantity, reserved FROM stock_balance"
    );
    differences += differenceCount(
      costSelect(null),
      "SELECT variant_id, avg_cost FROM stock_item_cost"
    );
    differences += differenceCount(
      "SELECT variant_id, warehouse_id, SUM(quantity), SUM(reserved) FROM stock_balance GROUP BY 1, 2",
      "SELECT variant_id, warehouse_id, quantity, reserved FROM stock_summary"
    );
    differences += differenceCount(
      `${TOTALS_SELECT} GROUP BY s.variant_id`,
      `SELECT ${TOTALS_COLUMNS.slice(1, -1)} FROM stock_item_total`
    );
    differences += differenceCount(
      dailySelect(null),
      "SELECT date, warehouse_id, variant_id, net, issued, consumed FROM stock_daily"
    );
    // A summary's value against the variant's average now, a page at a time.
    let after = "";
    for (;;) {
      const page = x.all<{
        key: string;
        quantity: number;
        value: number;
        avg_cost: number;
      }>(
        `SELECT s.variant_id || '|' || s.warehouse_id AS key, s.quantity, s.value, COALESCE(c.avg_cost, 0) AS avg_cost
         FROM stock_summary s LEFT JOIN stock_item_cost c ON c.variant_id = s.variant_id
         WHERE s.variant_id || '|' || s.warehouse_id > ? ORDER BY s.variant_id, s.warehouse_id LIMIT 10000`,
        after
      );
      for (const row of page)
        if (
          row.value !== stockValue(row.quantity as Qty4, row.avg_cost as Price4)
        )
          differences += 1;
      if (page.length < 10_000) break;
      after = (page[page.length - 1] as { key: string }).key;
    }
    // Serial numbers: what each one's movements and states say against the table.
    const expected = new Map<string, SerialPlace>();
    for (const serialId of serialsOf(null))
      expected.set(serialId, serialPlace(serialId));
    for (const row of x.all<SerialPlace & { serial_id: string }>(
      "SELECT serial_id, status, warehouse_id, location_id FROM stock_serial_state"
    )) {
      const place = expected.get(row.serial_id);
      if (
        place === undefined ||
        place.status !== row.status ||
        place.warehouse_id !== row.warehouse_id ||
        place.location_id !== row.location_id
      )
        differences += 1;
      expected.delete(row.serial_id);
    }
    differences += expected.size;
    const checkedRows = (
      x.get<{ n: number }>("SELECT COUNT(*) AS n FROM stock_balance") as {
        n: number;
      }
    ).n;
    const rebuilt = repair && differences > 0;
    if (rebuilt) rebuild(null);
    return { checkedRows, differences, rebuilt };
  };

  return {
    virtualKind,
    averageCost,
    afterMovement,
    afterReservation,
    settleSerial,
    rebuild,
    verify,
  };
};

export { createDerived };
export type { Derived };
