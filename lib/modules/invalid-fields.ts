import type { FieldIssue } from "@handijitcom/data";

import StockError from "../core/StockError";

/** A refusal of several fields at once: the first issue's sentence is the message. */
const invalidFields = (
  issues: readonly FieldIssue[],
  fallback: string
): StockError =>
  new StockError(issues[0]?.message ?? fallback, "INVALID", {
    fields: [...issues],
  });

export default invalidFields;
