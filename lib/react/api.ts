import type { AccountId, ProductId } from "@handijitcom/domain-product";
import type {
  ItemLabelSize,
  ShelfLabelSize,
  StockDocument,
  StockItemEntryInput,
  StockItemMovementPage,
  StockItemMovementQuery,
  StockItemSettingsInput,
  StockItemView,
  StockLabel,
} from "@handijitcom/domain-stock";

/**
 * What the stock screens call: the program's channels around `stockItem`'s functions
 * (`@handijitcom/domain-stock/sqlite`). An engine's view may carry fields of its own (`View`).
 */
type StockItemApi<
  Document extends StockDocument = StockDocument,
  View extends StockItemView = StockItemView,
> = {
  readonly view: (input: { product: ProductId }) => Promise<View>;
  readonly movements: (
    query: StockItemMovementQuery
  ) => Promise<StockItemMovementPage<Document>>;
  readonly enter: (input: StockItemEntryInput) => Promise<unknown>;
  readonly settings: (input: StockItemSettingsInput) => Promise<unknown>;
  /** The suppliers a search finds; left out, the settings show no supplier. */
  readonly suppliers?: (
    query: string
  ) => Promise<readonly { readonly id: AccountId; readonly name: string }[]>;
  /** Left out, the card prints no label of its own. */
  readonly itemLabel?: (input: {
    product: ProductId;
    count: number;
    size: ItemLabelSize;
  }) => Promise<StockLabel>;
  /** Left out, the card prints no shelf label. */
  readonly shelfLabel?: (input: {
    product: ProductId;
    size: ShelfLabelSize;
  }) => Promise<StockLabel>;
};

export type { StockItemApi };
