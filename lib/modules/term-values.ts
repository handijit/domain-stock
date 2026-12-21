import type { StockTerm } from "../constants/terms.constants";

const lower = (word: string): string => word.toLocaleLowerCase("tr-TR");

/** The marks a sentence names the card by: `{Item}`, `{item}`, `{ItemGen}`, `{itemGen}`. */
const termValues = (
  term: StockTerm
): Readonly<Record<"Item" | "item" | "ItemGen" | "itemGen", string>> => ({
  Item: term.one,
  item: lower(term.one),
  ItemGen: term.genitive,
  itemGen: lower(term.genitive),
});

export default termValues;
