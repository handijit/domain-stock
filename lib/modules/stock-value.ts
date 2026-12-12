import { lineAmount } from "@handijitcom/decimal";
import type { Kurus, Price4, Qty4 } from "@handijitcom/decimal";

/** A stock's value at an average cost (data contract §4's line formula, stock extraction SÇ10). */
const stockValue = (quantity: Qty4, average: Price4): Kurus =>
  lineAmount(quantity, average);

export default stockValue;
