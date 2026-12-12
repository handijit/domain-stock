import { IMEI_LENGTH } from "../constants/stock.constants";
import { imeiDigits, luhnValid } from "../helpers/imei.helper";

/** Why a serial number is not an IMEI. */
type ImeiProblem = "length" | "digits" | "check";

/** Why a serial number is not an IMEI, or null when it is one. Spaces and dashes are ignored. */
const imeiProblem = (value: string): ImeiProblem | null => {
  const digits = imeiDigits(value);
  if (!/^\d*$/.test(digits)) return "digits";
  if (digits.length !== IMEI_LENGTH) return "length";
  return luhnValid(digits) ? null : "check";
};

export type { ImeiProblem };
export default imeiProblem;
