import { describe, expect, it } from "vitest";

import { isStockError } from "../../lib";
import type {
  MovementInput,
  MovementSource,
  NegativeStockPolicy,
} from "../../lib";
import { virtualWarehouseId } from "../../lib/sqlite";
import { ledgerInvariants, seededRandom } from "../../lib/testing";
import { DAY, lira, openStock, units } from "../support/db";

// 1.x tests/unit/engine/invariants.property.test.ts at the ledger's level: random sequences of
// every write path of the ledger (receipts at a cost or none, sales by allocation, transfers on
// the road received in parts, written off or sent back, location moves, reversals, reservations,
// count differences, custody out, back and consumed, scrap, recorded serial states, lots
// quarantined as days pass) under each negative stock policy. After every step the ledger's
// promises must hold (`ledgerInvariants`); a refused step leaves nothing behind. Fixed seeds keep
// it repeatable; a failure prints the shortest sequence that still breaks the same promise.

const SEEDS = [
  1, 2, 3, 5, 8, 11, 12, 15, 24, 35, 41, 57, 101, 223, 273, 300, 333, 377, 401,
  449,
];
const LENGTH = 60;
const POLICIES: NegativeStockPolicy[] = ["forbid", "warn", "allow"];
const OPS = [
  "receipt",
  "receipt",
  "issue",
  "issue",
  "issue",
  "transfer",
  "receive",
  "receive",
  "shelf",
  "reverse",
  "reverse",
  "reserve",
  "release",
  "count",
  "custody",
  "custodyBack",
  "consume",
  "scrap",
  "serialState",
  "days",
] as const;

type Step = { op: (typeof OPS)[number]; r: number[] };

const generate = (seed: number, length: number): Step[] => {
  const next = seededRandom(seed);
  return Array.from({ length }, () => ({
    op: OPS[Math.floor(next() * OPS.length)] ?? "receipt",
    r: Array.from({ length: 12 }, () => next()),
  }));
};

/** Builds a world, runs the steps, answers the first broken promise (with its step). */
const runWorld = (
  steps: readonly Step[],
  policy: NegativeStockPolicy,
  log: (line: string) => void = () => undefined
): { violation: string | null; at: number; refused: number } => {
  const t = openStock();
  t.setPolicy(policy);
  try {
    const A = t.warehouse("A");
    const B = t.warehouse("B");
    const W = [A, B];
    const transit = virtualWarehouseId("transit");
    const custody = virtualWarehouseId("custody");
    const scrap = virtualWarehouseId("scrap");
    const shelves = {
      [A]: [
        null,
        t.location(A, "X-01"),
        t.location(A, "X-02"),
        t.location(A, "Q-01", "quarantine"),
      ],
      [B]: [null, t.location(B, "Y-01"), t.location(B, "R-01", "return")],
    };
    const P1 = t.product("P1");
    const P2 = t.product("P2");
    const L1 = t.product("L1", { tracking: "lot", expiryKind: "use_by" });
    const S1 = t.product("S1", { tracking: "serial" });
    const items = [P1, P2, L1, S1];
    let serialNumber = 0;
    let documentNumber = 0;
    const sources: MovementSource[] = [];
    const transfers: {
      source: MovementSource;
      line: string;
      variantId: string;
      from: string;
      to: string;
    }[] = [];
    const reservations: MovementSource[] = [];
    const newSource = (): MovementSource => {
      documentNumber += 1;
      const source = {
        type: "test.document",
        id: `0193a3c4-7e21-7a3b-9c4d-${String(documentNumber).padStart(12, "0")}`,
      };
      sources.push(source);
      return source;
    };
    const pick = <T>(list: readonly T[], r: number): T =>
      list[Math.floor(r * list.length)] as T;
    const quantity = (r: number) => units(1 + Math.floor(r * 6));
    const lotFor = (r: number): string =>
      t.stock.lots.getOrCreate({
        productId: L1.productId,
        lotNo: `L${String(Math.floor(r * 4))}`,
        expiresOn: `2026-${String(11 + Math.floor(r * 2)).padStart(2, "0")}-${String(10 + Math.floor(r * 15))}`,
      });
    /** Takes `amount` of an item from a warehouse by allocation; under "allow" the rest below zero. */
    const takeOut = (
      item: (typeof items)[number],
      warehouseId: string,
      amount: number,
      kind: MovementInput["kind"],
      r: number[]
    ): MovementInput[] => {
      if (item === S1) {
        const serial = t.stock.serials.available(S1.variantId, warehouseId)[0];
        if (serial === undefined) return [];
        return [
          {
            variantId: S1.variantId,
            warehouseId,
            locationId: t.stock.serials.locationOf(serial.id, warehouseId),
            serialId: serial.id,
            direction: -1,
            quantity: units(1),
            kind,
          },
        ];
      }
      const allocation = t.stock.allocate({
        variantId: item.variantId,
        warehouseId,
        quantity: amount as never,
        sellableOnly: (r[5] ?? 0) < 0.8,
      });
      const parts = allocation.parts.map((part) => ({
        variantId: item.variantId,
        warehouseId,
        locationId: part.locationId,
        lotId: part.lotId,
        direction: -1 as const,
        quantity: part.quantity,
        kind,
      }));
      if (allocation.missing > 0 && item !== L1)
        parts.push({
          variantId: item.variantId,
          warehouseId,
          locationId: null,
          lotId: null,
          direction: -1,
          quantity: allocation.missing,
          kind,
        });
      return parts;
    };
    const fingerprint = (): string =>
      JSON.stringify([
        t.db.prepare("SELECT COUNT(*) AS n FROM stock_movement").get(),
        t.db.prepare("SELECT * FROM stock_balance ORDER BY 1, 2, 3, 4").all(),
        t.db.prepare("SELECT * FROM stock_reservation ORDER BY id").all(),
        t.db.prepare("SELECT * FROM stock_serial_state ORDER BY 1").all(),
      ]);
    let refused = 0;
    for (const [index, step] of steps.entries()) {
      const r = step.r;
      const item = pick(items, r[0] ?? 0);
      const warehouseId = pick(W, r[1] ?? 0);
      const before = fingerprint();
      try {
        switch (step.op) {
          case "receipt": {
            const locationId = pick(shelves[warehouseId]!, r[2] ?? 0);
            const serialId =
              item === S1
                ? t.stock.serials.register({
                    variantId: S1.variantId,
                    serialNo: `SN${String((serialNumber += 1))}`,
                  })
                : null;
            t.stock.post(newSource(), [
              {
                variantId: item.variantId,
                warehouseId,
                locationId,
                lotId: item === L1 ? lotFor(r[3] ?? 0) : null,
                serialId,
                direction: 1,
                quantity: item === S1 ? units(1) : quantity(r[4] ?? 0),
                unitCost:
                  (r[6] ?? 0) < 0.8
                    ? lira(1 + Math.floor((r[7] ?? 0) * 40))
                    : null,
                kind: (r[8] ?? 0) < 0.5 ? "receipt" : "opening",
              },
            ]);
            break;
          }
          case "issue":
            t.stock.post(
              newSource(),
              takeOut(item, warehouseId, quantity(r[4] ?? 0), "issue", r),
              {
                allowNegative: (r[9] ?? 0) < 0.5,
              }
            );
            break;
          case "scrap": {
            const out = takeOut(
              item,
              warehouseId,
              quantity(r[4] ?? 0),
              "scrap",
              r
            );
            t.stock.post(newSource(), [
              ...out,
              ...out.map((movement) => ({
                ...movement,
                warehouseId: scrap,
                locationId: null,
                direction: 1 as const,
              })),
            ]);
            break;
          }
          case "transfer": {
            const to = warehouseId === A ? B : A;
            const source = newSource();
            const line = `0193a3c4-7e21-7a3b-8000-${String(index).padStart(12, "0")}`;
            const out = takeOut(
              item,
              warehouseId,
              quantity(r[4] ?? 0),
              "transfer_out",
              r
            ).map((movement) => ({
              ...movement,
              sourceLineId: line,
            }));
            t.stock.post(source, [
              ...out,
              ...out.map((movement) => ({
                ...movement,
                warehouseId: transit,
                locationId: null,
                direction: 1 as const,
                kind: "transfer_in" as const,
              })),
            ]);
            if (out.length > 0)
              transfers.push({
                source,
                line,
                variantId: item.variantId,
                from: warehouseId,
                to,
              });
            break;
          }
          case "receive": {
            const transfer = pick(transfers, r[2] ?? 0);
            if (transfer === undefined) break;
            // What this line still has on its way, lot by lot (never another transfer's).
            const open = t.db
              .prepare(
                `SELECT lot_id, serial_id, SUM(direction * quantity) AS q FROM stock_movement
                 WHERE source_line_id = ? AND warehouse_id = ? GROUP BY lot_id, serial_id HAVING q > 0`
              )
              .all(transfer.line, transit) as {
              lot_id: string | null;
              serial_id: string | null;
              q: number;
            }[];
            const movements: MovementInput[] = [];
            const outcome = r[3] ?? 0;
            for (const part of open) {
              const arrived =
                part.serial_id !== null
                  ? part.q
                  : Math.floor((part.q * (r[4] ?? 0)) / 10_000) * 10_000;
              const rest = part.q - arrived;
              const common = {
                variantId: transfer.variantId,
                lotId: part.lot_id,
                serialId: part.serial_id,
                sourceLineId: transfer.line,
              };
              if (arrived > 0)
                movements.push(
                  {
                    ...common,
                    warehouseId: transit,
                    direction: -1,
                    quantity: arrived as never,
                    kind: "transfer_in",
                  },
                  {
                    ...common,
                    warehouseId: transfer.to,
                    direction: 1,
                    quantity: arrived as never,
                    kind: "transfer_in",
                  }
                );
              if (rest > 0 && outcome < 0.4)
                movements.push(
                  {
                    ...common,
                    warehouseId: transit,
                    direction: -1,
                    quantity: rest as never,
                    kind: "scrap",
                  },
                  {
                    ...common,
                    warehouseId: scrap,
                    direction: 1,
                    quantity: rest as never,
                    kind: "scrap",
                  }
                );
              else if (rest > 0 && outcome < 0.7)
                movements.push(
                  {
                    ...common,
                    warehouseId: transit,
                    direction: -1,
                    quantity: rest as never,
                    kind: "transfer_in",
                  },
                  {
                    ...common,
                    warehouseId: transfer.from,
                    direction: 1,
                    quantity: rest as never,
                    kind: "transfer_in",
                    note: "Kaynağa döndü",
                  }
                );
            }
            t.stock.post(transfer.source, movements);
            break;
          }
          case "shelf": {
            const from = pick(shelves[warehouseId]!, r[2] ?? 0);
            const to = pick(shelves[warehouseId]!, r[3] ?? 0);
            const serial = t.stock.serials.available(
              S1.variantId,
              warehouseId
            )[0];
            t.stock.locations.move({
              variantId: item.variantId,
              warehouseId,
              fromLocationId: item === S1 ? (serial?.locationId ?? null) : from,
              toLocationId: to,
              quantity: item === S1 ? units(1) : quantity(r[4] ?? 0),
              serialNo: item === S1 ? (serial?.serialNo ?? "YOK") : null,
            });
            break;
          }
          case "reverse": {
            const source = pick(sources, r[2] ?? 0);
            if (source !== undefined)
              t.stock.reverse(source, { allowNegative: (r[9] ?? 0) < 0.5 });
            break;
          }
          case "reserve": {
            const source = {
              type: "test.line",
              id: `0193a3c4-7e21-7a3b-a000-${String(index).padStart(12, "0")}`,
            };
            t.stock.reserve({
              source,
              variantId: item.variantId,
              warehouseId,
              quantity: quantity(r[4] ?? 0),
            });
            reservations.push(source);
            break;
          }
          case "release": {
            const source = pick(reservations, r[2] ?? 0);
            if (source !== undefined) t.stock.release(source);
            break;
          }
          case "count": {
            // A count difference on one key: what was counted against what is there.
            const key = t.stock.count.snapshot({
              warehouseId,
              variantIds: [item.variantId],
            })[0];
            if (key === undefined || item === S1) break;
            const counted = Math.max(
              0,
              key.quantity + Math.floor(((r[4] ?? 0) - 0.5) * 6) * 10_000
            );
            const difference = t.stock.count.difference(
              counted as never,
              key.quantity,
              0 as never
            );
            if (difference === 0) break;
            t.stock.post(newSource(), [
              {
                variantId: item.variantId,
                warehouseId,
                locationId: key.locationId,
                lotId: key.lotId,
                direction: difference > 0 ? 1 : -1,
                quantity: Math.abs(difference) as never,
                kind: difference > 0 ? "count_surplus" : "count_shortage",
              },
            ]);
            break;
          }
          case "custody": {
            const out = takeOut(
              item,
              warehouseId,
              quantity(r[4] ?? 0),
              "custody_out",
              r
            );
            t.stock.post(newSource(), [
              ...out,
              ...out.map((movement) => ({
                ...movement,
                warehouseId: custody,
                locationId: null,
                direction: 1 as const,
              })),
            ]);
            break;
          }
          case "custodyBack":
          case "consume": {
            const held = t.db
              .prepare(
                `SELECT location_key, lot_key, quantity FROM stock_balance WHERE variant_id = ? AND warehouse_id = ? AND quantity > 0`
              )
              .get(item.variantId, custody) as
              { lot_key: string; quantity: number } | undefined;
            if (held === undefined) break;
            const serial =
              item === S1
                ? (t.db
                    .prepare(
                      "SELECT serial_id FROM stock_serial_state WHERE status = 'in_custody' LIMIT 1"
                    )
                    .get() as { serial_id: string } | undefined)
                : undefined;
            if (item === S1 && serial === undefined) break;
            const amount =
              item === S1
                ? 10_000
                : Math.min(held.quantity, quantity(r[4] ?? 0));
            const common = {
              variantId: item.variantId,
              lotId: held.lot_key === "" ? null : held.lot_key,
              serialId: serial?.serial_id ?? null,
              quantity: amount as never,
            };
            t.stock.post(
              newSource(),
              step.op === "consume"
                ? [
                    {
                      ...common,
                      warehouseId: custody,
                      direction: -1,
                      kind: "consumption",
                      attributedWarehouseId: warehouseId,
                    },
                  ]
                : [
                    {
                      ...common,
                      warehouseId: custody,
                      direction: -1,
                      kind: "custody_return",
                    },
                    {
                      ...common,
                      warehouseId,
                      direction: 1,
                      kind: "custody_return",
                    },
                  ]
            );
            if (
              step.op === "consume" &&
              serial !== undefined &&
              (r[10] ?? 0) < 0.5
            )
              t.stock.serials.recordState({
                serialId: serial.serial_id,
                status: "scrapped",
              });
            break;
          }
          case "serialState": {
            const serial = t.stock.serials
              .list(S1.variantId)
              .find((row) => row.status === "sold");
            if (serial !== undefined)
              t.stock.serials.recordState({
                serialId: serial.id,
                status: "returned",
              });
            break;
          }
          case "days":
            t.advance(Math.floor((r[2] ?? 0) * 20) * DAY);
            t.stock.lots.quarantineExpired();
            break;
        }
        log(`${String(index)} ${step.op}: ok`);
      } catch (error) {
        if (!isStockError(error)) throw error;
        refused += 1;
        log(`${String(index)} ${step.op}: ${error.code} ${error.message}`);
        if (fingerprint() !== before)
          return { violation: `halfdone: ${step.op}`, at: index, refused };
      }
      const broken = ledgerInvariants(t.db, () => t.stock.verify(false), {
        forbid: policy === "forbid",
      });
      if (broken.length > 0)
        return { violation: broken.join("; "), at: index, refused };
    }
    return { violation: null, at: -1, refused };
  } finally {
    t.close();
  }
};

const kindOf = (violation: string): string =>
  violation.split(":")[0] ?? violation;

/** The shortest prefix, then the fewest steps, that still breaks the same promise. */
const shrink = (
  steps: readonly Step[],
  policy: NegativeStockPolicy
): Step[] => {
  const first = runWorld(steps, policy);
  const kind = kindOf(first.violation as string);
  let current = steps.slice(0, first.at + 1);
  for (let index = current.length - 2; index >= 0; index -= 1) {
    const candidate = [...current.slice(0, index), ...current.slice(index + 1)];
    const result = runWorld(candidate, policy);
    if (result.violation !== null && kindOf(result.violation) === kind)
      current = candidate;
  }
  return current;
};

describe("ledger invariants under random operations", () => {
  it.each(POLICIES)(
    "every promise holds under policy %s",
    (policy) => {
      const failures: string[] = [];
      let refused = 0;
      for (const seed of SEEDS) {
        const steps = generate(seed * 7919 + policy.length, LENGTH);
        const result = runWorld(steps, policy);
        refused += result.refused;
        if (result.violation === null) continue;
        const minimal = shrink(steps, policy);
        const lines: string[] = [];
        const again = runWorld(minimal, policy, (line) => lines.push(line));
        failures.push(
          `seed ${String(seed)} (step ${String(result.at)}): ${String(again.violation)}\n${lines.join("\n")}`
        );
      }
      expect(failures).toEqual([]);
      // The worlds reach the refusals too, not only the happy paths.
      expect(refused).toBeGreaterThan(0);
    },
    120_000
  );
});
