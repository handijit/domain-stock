import { isServiceError } from "@handijitcom/data";

import type StockError from "../core/StockError";

/** True for a `StockError`, also one from another copy of this package or another process. */
const isStockError = (value: unknown): value is StockError =>
  isServiceError(value, "StockError");

export default isStockError;
