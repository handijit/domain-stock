import { ServiceError } from "@handijitcom/data";
import { describe, expect, test } from "vitest";

import {
  invalidFields,
  isStockError,
  reviveStockError,
  StockError,
} from "../../lib/index";

describe("StockError", () => {
  test("should be data's ServiceError with its own name, code and fields", () => {
    const error = new StockError("Depo kodunu yazın.", "INVALID", {
      fields: [{ field: "code", message: "Depo kodunu yazın." }],
    });
    expect(error).toBeInstanceOf(ServiceError);
    expect(error.name).toBe("StockError");
    expect(error.code).toBe("INVALID");
    expect(error.fields).toEqual([
      { field: "code", message: "Depo kodunu yazın." },
    ]);
    expect(new StockError("x", "NOT_FOUND").fields).toEqual([]);
  });

  test("should be recognised across copies and processes, never another error", () => {
    expect(isStockError(new StockError("x", "CONFLICT"))).toBe(true);
    // One rebuilt after a process boundary: an Error with the name, a code and fields.
    const crossed = Object.assign(new Error("x"), {
      name: "StockError",
      code: "INVALID",
      fields: [],
    });
    expect(isStockError(crossed)).toBe(true);
    expect(isStockError(new ServiceError("x", "INVALID"))).toBe(false);
    expect(isStockError(new Error("x"))).toBe(false);
    expect(isStockError({ name: "StockError" })).toBe(false);
    expect(isStockError(null)).toBe(false);
  });

  test("should come back from a failure that crossed a process", () => {
    const revived = reviveStockError({
      name: "StockError",
      code: "BLOCKED",
      message: "Depoda yeterli stok yok.",
      fields: [],
      details: { confirmable: true },
    });
    expect(revived).toBeInstanceOf(StockError);
    expect(revived.code).toBe("BLOCKED");
    expect(revived.details).toEqual({ confirmable: true });
  });
});

describe("invalidFields", () => {
  test("should refuse several fields with the first one's sentence", () => {
    const error = invalidFields(
      [
        { field: "code", message: "Kod?" },
        { field: "name", message: "Ad?" },
      ],
      "Yedek"
    );
    expect(error.code).toBe("INVALID");
    expect(error.message).toBe("Kod?");
    expect(error.fields).toHaveLength(2);
    expect(invalidFields([], "Yedek").message).toBe("Yedek");
  });
});
