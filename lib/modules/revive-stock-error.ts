import type { ServiceFailure } from "@handijitcom/data";

import StockError from "../core/StockError";
import type { StockErrorCode } from "../core/StockError";

/** A `StockError` rebuilt from a failure that crossed a process (data's service client). */
const reviveStockError = (failure: ServiceFailure): StockError =>
  new StockError(failure.message, failure.code as StockErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

export default reviveStockError;
