// The React entry: a card's stock page, its parts and its dialogs, built from @handijitcom/ui and
// @handijitcom/app-kit. It reaches the pure entry by its published name; the data comes through
// the `api` prop (the program's channels around `stockItem`). The list below IS the entry's
// public contract; this file holds no logic.
export type { StockItemApi } from "./react/api";
export {
  ItemLabelDialog,
  ShelfLabelDialog,
  StockEntryDialog,
  StockSettingsDialog,
} from "./react/dialogs";
export type {
  ItemLabelDialogProps,
  ShelfLabelDialogProps,
  StockEntryDialogProps,
  StockSettingsDialogProps,
} from "./react/dialogs";
export { StockItemPage } from "./react/page";
export type { StockItemPageProps } from "./react/page";
export {
  StockItemMovementTable,
  StockItemStock,
  StockItemSummary,
} from "./react/panels";
export type {
  StockItemMovementTableProps,
  StockItemStockProps,
  StockItemSummaryProps,
} from "./react/panels";
export { STOCK_ITEM_TEXTS } from "./react/texts";
export type { StockItemTexts } from "./react/texts";
export { StockItemTextsProvider, useStockItemTexts } from "./react/words";
export type { StockItemTextsProviderProps } from "./react/words";
