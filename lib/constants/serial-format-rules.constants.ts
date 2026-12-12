import fillText from "../modules/fill-text";
import imeiMessage from "../modules/imei-message";
import type { SerialFormatRule } from "../types/model";
import type { StockTexts } from "./texts.constants";

/**
 * The serial number formats the ledger ships a check for: `imei`, 15 digits with a valid check
 * digit, one device worldwide (a number in stock under one IMEI product is refused under
 * another). `free` has no rule and takes any number. A program or a sector package adds its own
 * with `createStockService`'s `serialFormats` (a chassis number, a warranty card number).
 */
const SERIAL_FORMAT_RULES: Readonly<Record<"imei", SerialFormatRule>> =
  Object.freeze({
    imei: Object.freeze({
      check: (value: string, texts: StockTexts) =>
        imeiMessage(value, texts.serials),
      uniqueAcrossProducts: true,
      inStock: (serial: string, _problem: string, texts: StockTexts) =>
        fillText(texts.products.imeiInStock, { serial }),
    }),
  });

export { SERIAL_FORMAT_RULES };
