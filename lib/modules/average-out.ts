import { divideRounded } from "@handijitcom/decimal";
import type { Price4, Qty4 } from "@handijitcom/decimal";

/**
 * The average cost once a costed inbound movement is taken back: its quantity and value come out
 * of the pool, `(held × average − quantity × cost) / (held − quantity)`. Null when nothing (or
 * less than nothing) would be left, or when the pool cannot give the value back (the result
 * rounds below zero: what left since went out at an average this movement had raised); the
 * caller then goes back to the average before that movement. A result in (−½, 0) rounds to 0.
 */
const averageOut = (
  held: Qty4,
  average: Price4,
  quantity: Qty4,
  cost: Price4
): Price4 | null => {
  const left = BigInt(held) - BigInt(quantity);
  if (left <= 0n) return null;
  const value =
    BigInt(held) * BigInt(average) - BigInt(quantity) * BigInt(cost);
  if (value >= 0n) return Number(divideRounded(value, left)) as Price4;
  return 2n * value >= -left ? (0 as Price4) : null;
};

export default averageOut;
