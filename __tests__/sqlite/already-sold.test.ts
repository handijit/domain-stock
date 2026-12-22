import { afterEach, describe, expect, test } from "vitest";

import { isStockError } from "../../lib";
import type { StockError } from "../../lib";
import { openStock, units } from "../support/db";
import type { TestStock } from "../support/db";

// 2.4.0: a single piece (a ring, a phone) sold on two receipts: the second is refused, and says
// that the piece was sold, not that it is in another warehouse.

let t: TestStock | undefined;
afterEach(() => {
  t?.close();
  t = undefined;
});

const refusal = (work: () => unknown): StockError => {
  try {
    work();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

const open = () => {
  t = openStock();
  const { stock } = t;
  const main = t.warehouse("MRK");
  const other = t.warehouse("VTR");
  const { variantId } = t.product("YZK", { tracking: "serial" });
  const serialId = stock.serials.register({ variantId, serialNo: "T-1" });
  const move = (
    source: string | null,
    direction: 1 | -1,
    kind: string,
    warehouseId: string = main,
    times = 1
  ) =>
    stock.post(
      source === null ? null : { type: "pos.cart", id: source },
      Array.from({ length: times }, () => ({
        variantId,
        warehouseId: warehouseId as never,
        direction,
        quantity: units(1),
        kind: kind as never,
        serialId,
      }))
    );
  move("mal", 1, "receipt");
  const count = () => stock.serials.history(serialId).length;
  return { stock, main, other, serialId, move, count };
};

const SOLD = "T-1 seri numarası daha önce satılmış ya da çıkmış.";

describe("a serial number sold twice", () => {
  test("should refuse the second receipt, name the first, and write nothing", () => {
    const { move, count, serialId, other } = open();
    move("fis-1", -1, "issue");
    const before = count();
    for (const warehouse of [undefined, other]) {
      expect(
        refusal(() => move("fis-2", -1, "issue", warehouse))
      ).toMatchObject({
        code: "INVALID",
        message: SOLD,
        fields: [{ field: "serialId", message: SOLD }],
        details: {
          reason: "already_sold",
          serialId,
          serialNo: "T-1",
          source: { type: "pos.cart", id: "fis-1" },
        },
      });
    }
    expect(count()).toBe(before);
  });

  test("should tell a sale without a source as well", () => {
    const { move } = open();
    move(null, -1, "issue");
    expect(refusal(() => move("fis-2", -1, "issue")).details).toMatchObject({
      reason: "already_sold",
      source: null,
    });
  });

  test("should sell a returned or a reversed piece again, once", () => {
    const { stock, move, serialId } = open();
    move("fis-1", -1, "issue");
    move("iade-1", 1, "sales_return");
    move("fis-2", -1, "issue");
    expect(stock.serials.get(serialId)?.status).toBe("sold");
    expect(refusal(() => move("fis-3", -1, "issue")).details).toMatchObject({
      source: { id: "fis-2" },
    });
    stock.reverse({ type: "pos.cart", id: "fis-2" });
    move("fis-3", -1, "issue");
    expect(refusal(() => move("fis-4", -1, "issue")).details).toMatchObject({
      source: { id: "fis-3" },
    });
  });

  test("should keep the other refusals: another warehouse, twice on one receipt, sent back", () => {
    const { move, other } = open();
    const notHere = "T-1 seri numarası bu depoda stokta değil.";
    const plain = (work: () => unknown) => {
      const error = refusal(work);
      expect(error.message).toBe(notHere);
      expect(error.details?.reason).toBeUndefined();
    };
    plain(() => move("fis-1", -1, "issue", other));
    plain(() => move("fis-1", -1, "issue", undefined, 2));
    move("iade", -1, "purchase_return");
    plain(() => move("fis-1", -1, "issue"));
  });
});
