import { describe, expect, it } from "vitest";

import type { SqlConnection } from "@handijitcom/data/sqlite";

import { ledgerInvariants, seededRandom } from "../../lib/testing";
import { openStock } from "../support/db";
import { sampleBusiness } from "../support/world";

// The invariant checker itself: sound data passes, and each promise, broken by hand, is named.

const check = (
  tamper: (
    sql: (text: string) => void,
    world: ReturnType<typeof sampleBusiness>
  ) => void,
  forbid = true
) => {
  const t = openStock();
  const world = sampleBusiness(t);
  tamper((text) => t.db.exec(text), world);
  const found = ledgerInvariants(t.db, () => ({ differences: 0 }), { forbid });
  t.close();
  return found.map((line) => line.split(":")[0]);
};

describe("ledgerInvariants", () => {
  it("finds nothing in sound data, and passes the service's own check on", () => {
    const t = openStock();
    sampleBusiness(t);
    expect(
      ledgerInvariants(t.db, () => t.stock.verify(false), { forbid: true })
    ).toEqual([]);
    expect(
      ledgerInvariants(t.db, () => ({ differences: 2 }), { forbid: false })
    ).toEqual(["verify: differences=2"]);
    t.close();
  });

  it("names each broken promise", () => {
    expect(
      check((sql) =>
        sql(
          "UPDATE stock_balance SET quantity = quantity + 10000 WHERE location_key = '' AND lot_key = '' AND quantity > 0"
        )
      )
    ).toContain("summismatch");
    expect(
      check((sql, w) =>
        sql(
          `INSERT INTO stock_balance (variant_id, warehouse_id, location_key, lot_key, quantity) VALUES ('${w.idle.variantId}', '${w.spare}', '', '', 5)`
        )
      )
    ).toContain("summismatch");
    expect(
      check((sql) => sql("UPDATE stock_balance SET reserved = reserved + 1"))
    ).toContain("reserved");
    expect(
      check((sql) => sql("UPDATE stock_summary SET value = value + 1"))
    ).toContain("summary");
    expect(
      check((sql, w) =>
        sql(
          `INSERT INTO stock_summary (variant_id, warehouse_id, quantity, reserved, value) VALUES ('${w.idle.variantId}', '${w.spare}', 0, 0, 0)`
        )
      )
    ).toContain("summaryextra");
    expect(
      check((sql) =>
        sql("UPDATE stock_item_total SET visible_value = visible_value + 1")
      )
    ).toContain("varianttotals");
    expect(
      check((sql) => sql("UPDATE stock_daily SET net = net + 1"))
    ).toContain("daily");
    const negative = check((sql) =>
      sql("UPDATE stock_balance SET quantity = -1 WHERE lot_key <> ''")
    );
    expect(negative).toEqual(
      expect.arrayContaining(["negshelf", "negwh", "neglot"])
    );
    expect(
      check(
        (sql) =>
          sql("UPDATE stock_balance SET quantity = -1 WHERE lot_key <> ''"),
        false
      )
    ).not.toContain("negshelf");
    expect(
      check((sql) => sql("UPDATE stock_balance SET reserved = -1"))
    ).toContain("negreserved");
    expect(
      check((sql) =>
        sql(
          "UPDATE stock_movement SET direction = -1 WHERE source_line_id IS NOT NULL AND kind = 'transfer_in'"
        )
      )
    ).toContain("transitline");
    expect(
      check((sql, w) =>
        sql(
          `UPDATE stock_balance SET quantity = -10000 WHERE variant_id = '${w.phone.variantId}'`
        )
      )
    ).toEqual(expect.arrayContaining(["serialneg", "serial"]));
    expect(
      check((sql) =>
        sql(
          "UPDATE stock_serial_state SET status = 'sold' WHERE status = 'in_stock'"
        )
      )
    ).toEqual(expect.arrayContaining(["serial", "serialtrail"]));
    expect(
      check((sql) =>
        sql("UPDATE stock_movement SET avg_cost_after = avg_cost_after + 1")
      )
    ).toContain("avgafter");
    expect(
      check((sql) => sql("UPDATE stock_item_cost SET avg_cost = avg_cost + 1"))
    ).toContain("avgvariant");
  });

  it("reports a file SQLite's own check finds damaged", () => {
    const t = openStock();
    const damaged: SqlConnection = {
      exec: (sql) => t.db.exec(sql),
      prepare: (sql) =>
        sql === "PRAGMA quick_check"
          ? {
              run: () => ({ changes: 0, lastInsertRowid: 0 }),
              get: () => undefined,
              all: () => [{ quick_check: "bad page" }],
            }
          : t.db.prepare(sql),
    };
    expect(
      ledgerInvariants(damaged, () => ({ differences: 0 }), { forbid: false })
    ).toEqual(['quickcheck: [{"quick_check":"bad page"}]']);
    t.close();
  });
});

describe("seededRandom", () => {
  it("gives the same numbers for the same seed, in [0, 1)", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const first = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(first);
    expect(first.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(seededRandom(43)()).not.toBe(first[0]);
  });
});
