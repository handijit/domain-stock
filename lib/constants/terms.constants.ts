/** What a program calls the card it keeps in stock, at a sentence's head. */
type StockTerm = {
  /** "Ürün", "Parça". */
  readonly one: string;
  /** The genitive: "Ürünün", "Parçanın". */
  readonly genitive: string;
};

/** The two words the engines use: `product` (the default) and `part` (a workshop). */
const STOCK_TERMS = Object.freeze({
  product: Object.freeze({ one: "Ürün", genitive: "Ürünün" }),
  part: Object.freeze({ one: "Parça", genitive: "Parçanın" }),
} satisfies Record<string, StockTerm>);

export { STOCK_TERMS };
export type { StockTerm };
