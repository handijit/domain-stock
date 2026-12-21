import {
  formatQuantity,
  ProgramRefusalError,
  fillText,
} from "@handijitcom/app-kit";
import { createTextsContext } from "@handijitcom/app-kit/react";
import type { TextsProviderProps } from "@handijitcom/app-kit/react";
import { isServiceError } from "@handijitcom/data";
import type { Qty4 } from "@handijitcom/decimal";
import { STOCK_TERMS, termValues } from "@handijitcom/domain-stock";
import type { StockTerm } from "@handijitcom/domain-stock";

import { STOCK_ITEM_TEXTS } from "./texts";
import type { StockItemTexts } from "./texts";

const { TextsProvider, useTexts } = createTextsContext(STOCK_ITEM_TEXTS, {
  name: "StockItemTexts",
});

/** Props of `StockItemTextsProvider`: the words to replace and the screens below it. */
type StockItemTextsProviderProps = TextsProviderProps<StockItemTexts>;

/** Gives every stock screen below it the program's texts, over those of a provider above. */
const StockItemTextsProvider = TextsProvider;

/** The texts of the nearest `StockItemTextsProvider`, or the defaults. */
const useStockItemTexts = (): StockItemTexts => useTexts();

/** Fills a sentence's marks, the card's word among them. */
type Say = (
  text: string,
  values?: Readonly<Record<string, string | number>>
) => string;

const sayWith =
  (term: StockTerm = STOCK_TERMS.product): Say =>
  (text, values = {}) =>
    fillText(text, { ...termValues(term), ...values });

/** A quantity with its unit, every decimal it has ("12 adet", "0,125 kg"). */
const quantityText = (quantity: Qty4, unit?: string): string => {
  let decimals = 4;
  while (decimals > 0 && quantity % 10 ** (5 - decimals) === 0) decimals -= 1;
  return formatQuantity(quantity, decimals, unit);
};

/** What a form shows of a refusal: a sentence per field it has, and one for the whole. */
type FormProblem = {
  readonly fields: Readonly<Record<string, string>>;
  readonly general: string | null;
};

const NO_PROBLEM: FormProblem = { fields: {}, general: null };

/** A refusal's own sentence; an unexpected error's text is never shown. */
const errorText = (error: unknown, texts: StockItemTexts): string =>
  isServiceError(error) || error instanceof ProgramRefusalError
    ? error.message
    : texts.failed;

/** A refusal put under the fields the form has; what belongs to none is said once above. */
const problemOf = (
  error: unknown,
  texts: StockItemTexts,
  known: readonly string[]
): FormProblem => {
  const issues =
    isServiceError(error) || error instanceof ProgramRefusalError
      ? error.fields
      : [];
  const fields = Object.fromEntries(
    issues
      .filter(({ field }) => known.includes(field))
      .map(({ field, message }) => [field, message])
  );
  return {
    fields,
    general: Object.keys(fields).length > 0 ? null : errorText(error, texts),
  };
};

export {
  errorText,
  NO_PROBLEM,
  problemOf,
  quantityText,
  sayWith,
  StockItemTextsProvider,
  useStockItemTexts,
};
export type { FormProblem, Say, StockItemTextsProviderProps };
