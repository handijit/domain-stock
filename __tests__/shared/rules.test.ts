import { describe, expect, test } from "vitest";

import {
  allocationKey,
  averageIn,
  averageOut,
  COSTED_INBOUND_KINDS,
  IMEI_LENGTH,
  imeiMessage,
  imeiProblem,
  isValidImei,
  MOVEMENT_KIND_RULES,
  MOVEMENT_KINDS,
  mergeStockTexts,
  SERIAL_FORMAT_RULES,
  shelfWords,
  STOCK_TERMS,
  STOCK_TEXTS,
  stockValue,
  termValues,
} from "../../lib/index";
import type { Price4, Qty4 } from "@handijitcom/decimal";

const q = (n: number): Qty4 => n as Qty4;
const p = (n: number): Price4 => n as Price4;

describe("averageIn", () => {
  test("should take the movement's own cost when nothing is held", () => {
    expect(averageIn(q(0), p(50_000), q(10_000), p(120_000))).toBe(120_000);
    expect(averageIn(q(-20_000), p(50_000), q(10_000), p(120_000))).toBe(
      120_000
    );
  });

  test("should weigh the pool and the movement, half away from zero", () => {
    // (10 × 10 TL + 10 × 20 TL) / 20 = 15 TL.
    expect(averageIn(q(100_000), p(100_000), q(100_000), p(200_000))).toBe(
      150_000
    );
    // (1 × 1 + 2 × 2) / 3 = 1.666… → 2.
    expect(averageIn(q(1), p(1), q(2), p(2))).toBe(2);
    // (3 × 1 + 1 × 2) / 4 = 1.25 → 1.
    expect(averageIn(q(3), p(1), q(1), p(2))).toBe(1);
  });
});

describe("averageOut", () => {
  test("should take a movement's quantity and value back out of the pool", () => {
    // 20 at 15 TL less 10 at 20 TL: 10 at 10 TL.
    expect(averageOut(q(200_000), p(150_000), q(100_000), p(200_000))).toBe(
      100_000
    );
  });

  test("should give null when nothing would be left", () => {
    expect(averageOut(q(10_000), p(1), q(10_000), p(1))).toBeNull();
    expect(averageOut(q(5_000), p(1), q(10_000), p(1))).toBeNull();
  });

  test("should give 0 for a result from −½ to 0 and null below it", () => {
    // (3 × 1 − 1 × 5) / 2 = −1: the pool cannot give the value back.
    expect(averageOut(q(3), p(1), q(1), p(5))).toBeNull();
    // (3 × 1 − 1 × 4) / 2 = −0.5 and (5 × 1 − 1 × 6) / 4 = −0.25: 0, as Math.round gives.
    expect(averageOut(q(3), p(1), q(1), p(4))).toBe(0);
    expect(averageOut(q(5), p(1), q(1), p(6))).toBe(0);
  });
});

describe("stockValue", () => {
  test("should value a quantity at an average in kuruş, half away from zero", () => {
    // 2,5 units at 3,0001 TL = 7,50025 TL → 750 kuruş.
    expect(stockValue(q(25_000), p(30_001))).toBe(750);
    expect(stockValue(q(-25_000), p(30_001))).toBe(-750);
    expect(stockValue(q(0), p(99_999))).toBe(0);
  });
});

describe("the IMEI check", () => {
  const good = "490154203237518";

  test("should take 15 digits with a valid Luhn digit, spaces and dashes ignored", () => {
    expect(IMEI_LENGTH).toBe(15);
    expect(imeiProblem(good)).toBeNull();
    expect(isValidImei("49-015420-323751-8")).toBe(true);
    expect(isValidImei("49 015420 323751 8")).toBe(true);
  });

  test("should name what is wrong", () => {
    expect(imeiProblem("49015420323751A")).toBe("digits");
    expect(imeiProblem("4901542032375")).toBe("length");
    expect(imeiProblem("490154203237519")).toBe("check");
    expect(isValidImei("")).toBe(false);
  });

  test("should answer the sentence for each problem, or null", () => {
    expect(imeiMessage(good)).toBeNull();
    expect(imeiMessage("12A")).toBe(
      "12A geçerli bir IMEI değil: IMEI yalnızca rakamdan oluşur. Kutudaki ya da cihazdaki (*#06#) IMEI’yi okutun."
    );
    expect(imeiMessage("12-3")).toBe(
      "12-3 geçerli bir IMEI değil: 3 hane, IMEI 15 hanedir. Kutudaki ya da cihazdaki (*#06#) IMEI’yi okutun."
    );
    expect(imeiMessage("490154203237519")).toBe(
      STOCK_TEXTS.serials.imeiCheck.replace("{value}", "490154203237519")
    );
    const texts = mergeStockTexts({ serials: { imeiLength: "{length}/15" } });
    expect(imeiMessage("123", texts.serials)).toBe("3/15");
  });

  test("should ship the IMEI as a serial number format, one device worldwide", () => {
    const rule = SERIAL_FORMAT_RULES.imei;
    expect(rule.uniqueAcrossProducts).toBe(true);
    expect(rule.check(good, STOCK_TEXTS)).toBeNull();
    expect(rule.check("1", STOCK_TEXTS)).toMatch(/geçerli bir IMEI değil/);
    expect(rule.inStock?.("ABC", "x", STOCK_TEXTS)).toBe(
      "Stokta IMEI olmayan seri numarası var (ABC). Önce o seriyi çıkarın ya da IMEI denetimini açmayın."
    );
  });
});

describe("the movement kinds", () => {
  test("should cost only the opening and the receipt among the sixteen", () => {
    expect(Object.keys(MOVEMENT_KIND_RULES)).toEqual([...MOVEMENT_KINDS]);
    expect([...COSTED_INBOUND_KINDS]).toEqual(["opening", "receipt"]);
    expect(Object.isFrozen(MOVEMENT_KIND_RULES)).toBe(true);
  });
});

describe("allocationKey", () => {
  test("should join a variant, a location and a lot, empty for none", () => {
    expect(allocationKey("v", null, null)).toBe("v::");
    expect(allocationKey("v", "l", "t")).toBe("v:l:t");
  });
});

describe("shelfWords and termValues", () => {
  test("should say a shelf code in words, and leave any other alone", () => {
    const where = STOCK_TEXTS.labels.shelfWhere;
    expect(shelfWords("Ç-03-2", where)).toBe("Ç bloğu · 3. raf · 2. göz");
    expect(shelfWords("Vitrin", where)).toBeNull();
  });

  test("should give the card's word at a sentence's head and inside it", () => {
    expect(termValues(STOCK_TERMS.product)).toEqual({
      Item: "Ürün",
      item: "ürün",
      ItemGen: "Ürünün",
      itemGen: "ürünün",
    });
  });
});
