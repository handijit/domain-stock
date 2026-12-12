import { describe, expect, test } from "vitest";

import { fillText, mergeStockTexts, STOCK_TEXTS } from "../../lib/index";

describe("mergeStockTexts", () => {
  test("should give the shipped sentences, or the program's over them", () => {
    expect(mergeStockTexts()).toEqual(STOCK_TEXTS);
    const merged = mergeStockTexts({ warehouses: { codeRequired: "Kod?" } });
    expect(merged.warehouses.codeRequired).toBe("Kod?");
    expect(merged.warehouses.nameRequired).toBe(
      STOCK_TEXTS.warehouses.nameRequired
    );
    expect(merged.lots).toEqual(STOCK_TEXTS.lots);
  });
});

describe("fillText", () => {
  test("should fill the marks it has values for and keep the others", () => {
    expect(fillText("{name}: {count} kalem", { name: "Kalem", count: 3 })).toBe(
      "Kalem: 3 kalem"
    );
    expect(fillText("{name} {lot}", { name: "Süt" })).toBe("Süt {lot}");
    expect(fillText("{name}")).toBe("{name}");
  });
});
