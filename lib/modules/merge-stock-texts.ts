import { STOCK_TEXTS } from "../constants/texts.constants";
import type {
  StockTextOverrides,
  StockTexts,
} from "../constants/texts.constants";

/** The sentences with a program's replacements over them. */
const mergeStockTexts = (overrides: StockTextOverrides = {}): StockTexts => {
  const merged: Record<string, Record<string, string>> = {};
  for (const [group, sentences] of Object.entries(STOCK_TEXTS))
    merged[group] = {
      ...sentences,
      ...(overrides[group as keyof StockTexts] as Record<string, string>),
    };
  return merged as StockTexts;
};

export default mergeStockTexts;
