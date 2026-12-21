import { ServiceError } from "@handijitcom/data";
import type { ServiceErrorOptions } from "@handijitcom/data";

/**
 * Why an operation was refused, in the data contract's codes (§10): `INVALID`, `NOT_FOUND`,
 * `CONFLICT`, `WRONG_STATUS` for what the card's kind does not take (stock of a card that keeps
 * none), and `BLOCKED` for a write that would take stock below zero (`details.reason`
 * `"negative_stock"`, with the shortages and whether the user may confirm them).
 */
type StockErrorCode =
  "INVALID" | "NOT_FOUND" | "CONFLICT" | "WRONG_STATUS" | "BLOCKED";

/**
 * A refusal with a sentence for the user (`message`, Turkish by default, from the program's
 * texts), a `code` and the fields to correct (`fields`, a form's `FieldIssue`s):
 * `@handijitcom/data`'s `ServiceError`, so the data process's bridge carries it to a screen with
 * its class, code and fields. A programmer's mistake (a wrong type, an unknown kind) is a
 * `TypeError` instead.
 */
class StockError extends ServiceError<StockErrorCode> {
  constructor(
    message: string,
    code: StockErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "StockError";
  }
}

export type { StockErrorCode };
export default StockError;
