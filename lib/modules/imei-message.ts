import { STOCK_TEXTS } from "../constants/texts.constants";
import type { StockTexts } from "../constants/texts.constants";
import { imeiDigits } from "../helpers/imei.helper";
import fillText from "./fill-text";
import imeiProblem from "./imei-problem";

/** The refusal for a serial number that is not an IMEI (null when it is one). */
const imeiMessage = (
  value: string,
  texts: StockTexts["serials"] = STOCK_TEXTS.serials
): string | null => {
  const problem = imeiProblem(value);
  if (problem === null) return null;
  const text =
    problem === "digits"
      ? texts.imeiDigits
      : problem === "length"
        ? texts.imeiLength
        : texts.imeiCheck;
  return fillText(text, { value, length: imeiDigits(value).length });
};

export default imeiMessage;
