import { isCalendarDate, uniqueKey } from "@handijitcom/data";
import type { FieldIssue } from "@handijitcom/data";

import { fillText, ONE_UNIT, StockError } from "@handijitcom/domain-stock";
import type {
  GoodsLineInput,
  GoodsReceipt,
  GoodsReceiptInput,
  MovementInput,
} from "@handijitcom/domain-stock";

import type { Catalog } from "./catalog";
import type { Internals, VariantFacts } from "./context";
import type { Ledger } from "./ledger";
import type { Lots } from "./lots";

/** Goods received: the stock half of a goods receipt; the document half is the engine's. */
type Goods = {
  /**
   * Refuses lines `receive` would refuse for their quantities, serial numbers, lots and expiry dates, before
   * the engine makes a document of them. The fields are `lines.<index>.<field>`.
   */
  readonly check: (lines: readonly GoodsLineInput[]) => void;
  /** Checks the lines and writes them into stock under their document. */
  readonly receive: (input: GoodsReceiptInput) => GoodsReceipt;
};

/** A line with its card's rules and its texts trimmed. */
type ReadyLine = {
  readonly line: GoodsLineInput;
  readonly facts: VariantFacts;
  readonly serials: readonly string[];
  readonly lot: string;
};

const createGoods = (
  x: Internals,
  catalog: Catalog,
  lots: Lots,
  ledger: Ledger
): Goods => {
  const { texts } = x;

  const ready = (lines: readonly GoodsLineInput[]): ReadyLine[] => {
    const issues: (FieldIssue & { reason: string })[] = [];
    const seen = new Set<string>();
    // The expiry date each lot has after the lines before this one.
    const dates = new Map<string, string | null>();
    const checked = lines.map((line, index): ReadyLine => {
      const issue = (field: string, reason: string, message: string): void => {
        issues.push({
          field: `lines.${String(index)}.${field}`,
          reason,
          message,
        });
      };
      const facts = x.variantFacts(line.variantId);
      if (facts === undefined)
        x.fail(
          "NOT_FOUND",
          texts.moves.productMissing,
          `lines.${String(index)}.variantId`
        );
      const expiresOn = line.expiresOn ?? null;
      if (expiresOn !== null && !isCalendarDate(expiresOn))
        throw new TypeError(
          `goods: expiresOn is a calendar day (YYYY-MM-DD), got ${JSON.stringify(expiresOn)}`
        );
      const serials = (line.serials ?? [])
        .map((serial) => serial.trim())
        .filter((serial) => serial !== "");
      const lot = (line.lot ?? "").trim();
      const isPositive =
        Number.isSafeInteger(line.quantity) && line.quantity > 0;
      if (!isPositive) issue("quantity", "quantity", texts.goods.quantity);
      else if (facts.wholeUnit && line.quantity % ONE_UNIT !== 0)
        issue(
          "quantity",
          "wholeQuantity",
          fillText(texts.ledger.wholeQuantity, { name: facts.name })
        );
      else if (facts.tracking === "serial") {
        if (serials.length * ONE_UNIT !== line.quantity)
          issue("serials", "serialCount", texts.goods.serialCount);
        for (const serial of serials) {
          const key = `${facts.productId}|${uniqueKey(serial)}`;
          if (seen.has(key))
            issue(
              "serials",
              "serialRepeated",
              fillText(texts.goods.serialRepeated, { serial })
            );
          seen.add(key);
          const problem = lots.serials.inboundProblem(line.variantId, serial);
          if (problem !== null) issue("serials", problem.code, problem.message);
        }
      }
      if (facts.tracking === "lot" && lot === "")
        issue("lot", "lotRequired", texts.goods.lotRequired);
      if (lot !== "") {
        const key = `${facts.productId}|${uniqueKey(lot)}`;
        const known =
          dates.get(key) ??
          lots.lots.find(facts.productId, lot)?.expiresOn ??
          null;
        if (known !== null && expiresOn !== null && known !== expiresOn)
          issue(
            "expiresOn",
            "expiryDiffers",
            fillText(texts.goods.expiryDiffers, {
              lot,
              date: known.split("-").reverse().join("."),
            })
          );
        if (facts.expiryKind !== "none" && known === null && expiresOn === null)
          issue(
            "expiresOn",
            "expiryRequired",
            fillText(texts.goods.expiryRequired, { lot })
          );
        dates.set(key, known ?? expiresOn);
      }
      return { line, facts, serials, lot };
    });
    const [first] = issues;
    if (first !== undefined)
      throw new StockError(first.message, "INVALID", {
        fields: issues.map(({ field, message }) => ({ field, message })),
        details: { reason: first.reason },
      });
    return checked;
  };

  const movementsOf = (
    { line, facts, serials, lot }: ReadyLine,
    date: string | undefined
  ): MovementInput[] => {
    const { variantId, warehouseId } = line;
    const cost =
      line.unitCost === undefined || line.unitCost === null
        ? {}
        : { unitCost: line.unitCost };
    const base = {
      variantId,
      warehouseId,
      locationId:
        line.locationId === undefined
          ? catalog.policies.defaultLocation(variantId, warehouseId)
          : line.locationId,
      direction: 1 as const,
      kind: "receipt",
      sourceLineId: line.sourceLineId ?? null,
      ...cost,
      ...(date === undefined ? {} : { date }),
    };
    const lotId =
      lot === ""
        ? null
        : lots.lots.getOrCreate({
            productId: facts.productId,
            lotNo: lot,
            expiresOn: line.expiresOn ?? null,
            ...cost,
          });
    // A serial number keeps the lot it came in; its movements are kept by the number alone.
    if (facts.tracking === "serial")
      return serials.map((serialNo) => ({
        ...base,
        quantity: ONE_UNIT as MovementInput["quantity"],
        serialId: lots.serials.register({
          variantId,
          serialNo,
          lotId,
          ...cost,
        }),
      }));
    return [{ ...base, quantity: line.quantity, lotId }];
  };

  return {
    check: (lines) => {
      ready(lines);
    },
    receive: ({ source, date, lines }) =>
      x.data.transaction(() => {
        const received = new Map<string, GoodsReceipt["received"][number]>();
        const movements = ready(lines).flatMap((line) => {
          const { variantId, warehouseId } = line.line;
          received.set(`${variantId}|${warehouseId}`, {
            variantId,
            warehouseId,
          });
          return movementsOf(line, date);
        });
        return {
          movementIds: ledger.post(source, movements),
          received: [...received.values()],
        };
      }),
  };
};

export { createGoods };
export type { Goods };
