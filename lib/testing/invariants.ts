import type { SqlConnection } from "@handijitcom/data/sqlite";
import type { Price4, Qty4 } from "@handijitcom/decimal";

import {
  averageIn,
  averageOut,
  COSTED_INBOUND_KINDS,
  ONE_UNIT,
  stockValue,
} from "@handijitcom/domain-stock";

type Row = Record<string, number | string | null>;

/**
 * Every promise the ledger makes, checked with SQL of its own (not the module's): answers the
 * broken ones, empty when the data is sound (1.x `ledger-invariants.ts`, at the package's level;
 * the promises about document lines stay with the engine's copy). `verify` is the service's own
 * check, which must find nothing. `forbid` adds the promises of the "negative stock forbidden"
 * policy; lots and serial numbers never go below zero under any policy. `costedKinds` names the
 * costed movement kinds a program added (`createStockService`'s `movementKinds`) beside the
 * shipped `COSTED_INBOUND_KINDS`.
 */
const ledgerInvariants = (
  db: SqlConnection,
  verify: () => { differences: number },
  options: { forbid: boolean; costedKinds?: readonly string[] }
): string[] => {
  const costedKinds: ReadonlySet<string> = new Set([
    ...COSTED_INBOUND_KINDS,
    ...(options.costedKinds ?? []),
  ]);
  const out: string[] = [];
  const all = (sql: string): Row[] => db.prepare(sql).all() as Row[];
  const show = (rows: readonly unknown[]): string =>
    JSON.stringify(rows.slice(0, 3));
  const check = (name: string, sql: string): void => {
    const rows = all(sql);
    if (rows.length > 0) out.push(`${name}: ${show(rows)}`);
  };
  const differences = verify().differences;
  if (differences !== 0) out.push(`verify: differences=${String(differences)}`);

  // Movement sums equal the balances, key by key.
  check(
    "summismatch",
    `WITH m AS (SELECT variant_id, warehouse_id, COALESCE(location_id, '') AS location_key, COALESCE(lot_id, '') AS lot_key,
                       SUM(direction * quantity) AS q FROM stock_movement GROUP BY 1, 2, 3, 4)
     SELECT m.*, b.quantity AS bq FROM m
     LEFT JOIN stock_balance b USING (variant_id, warehouse_id, location_key, lot_key)
     WHERE COALESCE(b.quantity, 0) <> m.q
     UNION ALL
     SELECT b.variant_id, b.warehouse_id, b.location_key, b.lot_key, NULL, b.quantity FROM stock_balance b
     WHERE b.quantity <> 0 AND NOT EXISTS (SELECT 1 FROM stock_movement x WHERE x.variant_id = b.variant_id
       AND x.warehouse_id = b.warehouse_id AND COALESCE(x.location_id, '') = b.location_key
       AND COALESCE(x.lot_id, '') = b.lot_key)`
  );
  // The reserved figures equal the open reservations.
  check(
    "reserved",
    `WITH r AS (SELECT variant_id, warehouse_id, SUM(quantity) AS q FROM stock_reservation
                WHERE released_at IS NULL AND deleted_at IS NULL GROUP BY 1, 2),
          b AS (SELECT variant_id, warehouse_id, SUM(reserved) AS q FROM stock_balance GROUP BY 1, 2)
     SELECT COALESCE(r.variant_id, b.variant_id) AS v, COALESCE(r.warehouse_id, b.warehouse_id) AS w, r.q AS rq, b.q AS bq
     FROM r FULL OUTER JOIN b ON r.variant_id = b.variant_id AND r.warehouse_id = b.warehouse_id
     WHERE COALESCE(r.q, 0) <> COALESCE(b.q, 0)`
  );

  // The summaries the lists read equal the balances, valued at the average now.
  const summaries = all(
    `WITH e AS (SELECT variant_id, warehouse_id, SUM(quantity) AS q, SUM(reserved) AS r FROM stock_balance GROUP BY 1, 2)
     SELECT e.variant_id, e.warehouse_id, e.q, e.r, s.quantity, s.reserved, s.value, COALESCE(c.avg_cost, 0) AS avg
     FROM e LEFT JOIN stock_summary s USING (variant_id, warehouse_id)
     LEFT JOIN stock_item_cost c ON c.variant_id = e.variant_id`
  ).filter(
    (row) =>
      row.quantity !== row.q ||
      row.reserved !== row.r ||
      row.value !== stockValue(row.q as Qty4, row.avg as Price4)
  );
  if (summaries.length > 0) out.push(`summary: ${show(summaries)}`);
  check(
    "summaryextra",
    `SELECT s.* FROM stock_summary s WHERE NOT EXISTS (SELECT 1 FROM stock_balance b
       WHERE b.variant_id = s.variant_id AND b.warehouse_id = s.warehouse_id)`
  );
  check(
    "varianttotals",
    `WITH e AS (SELECT s.variant_id, v.product_id,
                       SUM(CASE WHEN w.virtual_kind IS NULL THEN s.quantity ELSE 0 END) AS q,
                       SUM(CASE WHEN w.virtual_kind IS NULL THEN s.reserved ELSE 0 END) AS r,
                       SUM(CASE WHEN w.virtual_kind IS NULL THEN s.value ELSE 0 END) AS value,
                       SUM(CASE WHEN COALESCE(w.virtual_kind, 'transit') IN ('transit', 'custody') THEN s.quantity ELSE 0 END) AS vq,
                       SUM(CASE WHEN COALESCE(w.virtual_kind, 'transit') IN ('transit', 'custody') THEN s.reserved ELSE 0 END) AS vr,
                       SUM(CASE WHEN COALESCE(w.virtual_kind, 'transit') IN ('transit', 'custody') THEN s.value ELSE 0 END) AS vv
                FROM stock_summary s JOIN product_variant v ON v.id = s.variant_id JOIN stock_warehouse w ON w.id = s.warehouse_id
                GROUP BY 1)
     SELECT e.*, t.quantity, t.reserved, t.value AS tv, t.visible_quantity, t.visible_reserved, t.visible_value, t.product_id AS tp
     FROM e LEFT JOIN stock_item_total t ON t.variant_id = e.variant_id
     WHERE t.variant_id IS NULL OR t.quantity <> e.q OR t.reserved <> e.r OR t.value <> e.value
        OR t.visible_quantity <> e.vq OR t.visible_reserved <> e.vr OR t.visible_value <> e.vv OR t.product_id <> e.product_id`
  );
  check(
    "daily",
    `WITH e AS (SELECT date, warehouse_id, variant_id, SUM(net) AS net, SUM(issued) AS issued, SUM(consumed) AS consumed FROM (
                  SELECT date, warehouse_id, variant_id, direction * quantity AS net,
                         IIF(kind = 'issue', -direction * quantity, 0) AS issued, 0 AS consumed FROM stock_movement
                  UNION ALL
                  SELECT date, attributed_warehouse_id, variant_id, 0, 0, -direction * quantity FROM stock_movement
                  WHERE kind = 'consumption' AND attributed_warehouse_id IS NOT NULL) GROUP BY 1, 2, 3)
     SELECT e.*, d.net AS dn, d.issued AS di, d.consumed AS dc FROM e
     LEFT JOIN stock_daily d USING (date, warehouse_id, variant_id)
     WHERE COALESCE(d.net, 0) <> e.net OR COALESCE(d.issued, 0) <> e.issued OR COALESCE(d.consumed, 0) <> e.consumed`
  );

  if (options.forbid) {
    check(
      "negshelf",
      "SELECT variant_id, warehouse_id, location_key, lot_key, quantity FROM stock_balance WHERE quantity < 0"
    );
    check(
      "negwh",
      "SELECT variant_id, warehouse_id, SUM(quantity) AS q FROM stock_balance GROUP BY 1, 2 HAVING q < 0"
    );
  }
  check("negreserved", "SELECT * FROM stock_balance WHERE reserved < 0");
  check(
    "neglot",
    "SELECT variant_id, warehouse_id, lot_key, location_key, quantity FROM stock_balance WHERE lot_key <> '' AND quantity < 0"
  );
  // A source line never takes more out of Transit, lot by lot, than it put in.
  check(
    "transitline",
    `SELECT m.source_line_id, m.lot_id, SUM(m.direction * m.quantity) AS q FROM stock_movement m
     JOIN stock_warehouse w ON w.id = m.warehouse_id
     WHERE w.virtual_kind = 'transit' AND m.source_line_id IS NOT NULL GROUP BY 1, 2 HAVING q < 0`
  );

  // Serial-tracked stock: never below zero, and every unit on hand is a serial number that is there.
  check(
    "serialneg",
    `SELECT b.variant_id, b.warehouse_id, b.location_key, b.quantity FROM stock_balance b
     JOIN product_variant v ON v.id = b.variant_id JOIN product_product p ON p.id = v.product_id
     WHERE p.tracking = 'serial' AND b.quantity < 0`
  );
  check(
    "serial",
    `WITH s AS (SELECT s.variant_id, st.warehouse_id, COUNT(*) * ${String(ONE_UNIT)} AS n FROM stock_serial s
                JOIN stock_serial_state st ON st.serial_id = s.id
                WHERE st.status IN ('in_stock', 'in_custody') GROUP BY 1, 2),
          b AS (SELECT b.variant_id, b.warehouse_id, SUM(b.quantity) AS q FROM stock_balance b
                JOIN product_variant v ON v.id = b.variant_id JOIN product_product p ON p.id = v.product_id
                JOIN stock_warehouse w ON w.id = b.warehouse_id
                WHERE p.tracking = 'serial' AND COALESCE(w.virtual_kind, '') <> 'scrap' GROUP BY 1, 2)
     SELECT COALESCE(s.variant_id, b.variant_id) AS v, COALESCE(s.warehouse_id, b.warehouse_id) AS w, s.n, b.q
     FROM s FULL OUTER JOIN b ON s.variant_id = b.variant_id AND s.warehouse_id IS b.warehouse_id
     WHERE COALESCE(s.n, 0) <> COALESCE(b.q, 0)`
  );
  // Each serial number follows its own movements: in stock exactly where they leave it.
  check(
    "serialtrail",
    `WITH m AS (SELECT m.serial_id, m.warehouse_id, SUM(m.direction * m.quantity) AS q FROM stock_movement m
                JOIN stock_warehouse w ON w.id = m.warehouse_id
                WHERE m.serial_id IS NOT NULL AND COALESCE(w.virtual_kind, '') <> 'scrap'
                GROUP BY 1, 2 HAVING q <> 0)
     SELECT s.id, s.serial_no, st.status, st.warehouse_id, m.warehouse_id AS moved_to, m.q FROM stock_serial s
     JOIN stock_serial_state st ON st.serial_id = s.id
     LEFT JOIN m ON m.serial_id = s.id
     WHERE (st.status IN ('in_stock', 'in_custody') AND (m.q IS NOT ${String(ONE_UNIT)} OR m.warehouse_id IS NOT st.warehouse_id))
        OR (st.status NOT IN ('in_stock', 'in_custody') AND m.q IS NOT NULL)
        OR (SELECT COUNT(*) FROM m m2 WHERE m2.serial_id = s.id) > 1`
  );

  // The average cost replayed with the ledger's rule equals what the ledger wrote.
  const rows = db
    .prepare(
      `SELECT m.id, m.variant_id, m.direction, m.quantity, m.unit_cost, m.kind, m.avg_cost_after, m.reverses_id,
              COALESCE(w.virtual_kind = 'scrap', 0) AS is_scrap
       FROM stock_movement m JOIN stock_warehouse w ON w.id = m.warehouse_id
       ORDER BY m.variant_id, m.created_at, m.id`
    )
    .all() as {
    id: string;
    variant_id: string;
    direction: 1 | -1;
    quantity: number;
    unit_cost: number;
    kind: string;
    avg_cost_after: number;
    reverses_id: string | null;
    is_scrap: number;
  }[];
  let variant = "";
  let held = 0;
  let average = 0;
  const before = new Map<string, number>();
  const finalAverage = new Map<string, number>();
  for (const row of rows) {
    if (row.variant_id !== variant) {
      variant = row.variant_id;
      held = 0;
      average = 0;
    }
    before.set(row.id, average);
    const costed = costedKinds.has(row.kind);
    if (row.direction === 1 && costed && row.reverses_id === null)
      average = averageIn(
        held as Qty4,
        average as Price4,
        row.quantity as Qty4,
        row.unit_cost as Price4
      );
    else if (
      row.direction === -1 &&
      costed &&
      row.reverses_id !== null &&
      row.is_scrap !== 1
    )
      average =
        averageOut(
          held as Qty4,
          average as Price4,
          row.quantity as Qty4,
          row.unit_cost as Price4
        ) ?? (before.get(row.reverses_id) as number);
    if (row.is_scrap !== 1) held += row.direction * row.quantity;
    if (row.avg_cost_after !== average) {
      out.push(
        `avgafter: movement ${row.id}: ${String(row.avg_cost_after)} vs replay ${String(average)}`
      );
      break;
    }
    finalAverage.set(variant, average);
  }
  for (const [id, expected] of finalAverage) {
    const current = db
      .prepare("SELECT avg_cost FROM stock_item_cost WHERE variant_id = ?")
      .get(id) as { avg_cost: number } | undefined;
    if (current?.avg_cost !== expected) {
      out.push(
        `avgvariant: variant ${id}: ${String(current?.avg_cost)} vs ${String(expected)}`
      );
      break;
    }
  }

  const quick = all("PRAGMA quick_check");
  if (quick.length !== 1 || Object.values(quick[0] as Row)[0] !== "ok")
    out.push(`quickcheck: ${JSON.stringify(quick)}`);
  return out;
};

/** A small seeded generator (mulberry32): the same seed gives the same numbers in [0, 1). */
const seededRandom = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export { ledgerInvariants, seededRandom };
