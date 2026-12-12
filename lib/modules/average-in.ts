import { divideRounded } from "@handijitcom/decimal";
import type { Price4, Qty4 } from "@handijitcom/decimal";

/**
 * The average cost after a costed inbound movement (an opening, a receipt): with nothing held
 * (or less than nothing) it is the movement's own cost; otherwise
 * `(held × average + quantity × cost) / (held + quantity)`, on the exact product, rounded half away
 * from zero. Quantities are `Qty4`, costs `Price4`.
 */
const averageIn = (
  held: Qty4,
  average: Price4,
  quantity: Qty4,
  cost: Price4
): Price4 => {
  if (held <= 0) return cost;
  return Number(
    divideRounded(
      BigInt(held) * BigInt(average) + BigInt(quantity) * BigInt(cost),
      BigInt(held) + BigInt(quantity)
    )
  ) as Price4;
};

export default averageIn;
