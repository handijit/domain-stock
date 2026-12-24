import { RecordPage, useReadOnly } from "@handijitcom/app-kit/react";
import type { RecordPageProps, RecordTab } from "@handijitcom/app-kit/react";
import type { AccountId, ProductId } from "@handijitcom/domain-product";
import type {
  StockDocument,
  StockItemMovementPage,
  StockItemView,
  StockLabel,
  StockTerm,
} from "@handijitcom/domain-stock";
import { STOCK_TERMS } from "@handijitcom/domain-stock";
import { toast } from "@handijitcom/ui";
import type { MenuItem } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import type { StockItemApi } from "./api";
import {
  ItemLabelDialog,
  ShelfLabelDialog,
  StockEntryDialog,
  StockSettingsDialog,
} from "./dialogs";
import type { StockEntryDialogProps } from "./dialogs";
import {
  StockItemMovementTable,
  StockItemStock,
  StockItemSummary,
} from "./panels";
import { errorText, quantityText, sayWith, useStockItemTexts } from "./words";

/** Props of `StockItemPage`. */
type StockItemPageProps<
  Document extends StockDocument = StockDocument,
  View extends StockItemView = StockItemView,
> = Pick<RecordPageProps, "back" | "activeTabId" | "onTabChange"> & {
  readonly product: ProductId;
  readonly api: StockItemApi<Document, View>;
  /** What the program calls the card (`STOCK_TERMS`); default "Ürün". */
  readonly term?: StockTerm;
  /** False for a program that keeps no shelves. */
  readonly hasShelves?: boolean;
  /** The program's warehouses, the main one first, when it has several. */
  readonly warehouses?: StockEntryDialogProps["warehouses"];
  /** Names of the program's own movement kinds. */
  readonly kinds?: Readonly<Record<string, string>>;
  /** The program's own facts in the summary (`FormGridItem`s). */
  readonly summary?: (item: View) => ReactNode;
  /** Tabs of the program after the card's own. */
  readonly tabs?: (item: View) => readonly RecordTab[];
  /** Actions of the program after the card's own. */
  readonly actions?: (item: View) => readonly MenuItem[];
  /** "Düzenle": the program's own form of the card. */
  readonly onEdit?: (item: View) => void;
  /**
   * Opens the program's goods receipt with the card on it: "Mal kabul yaz" is then the next step of
   * a serial or lot tracked card, whose stock no entry by hand may bring in.
   */
  readonly onReceive?: (item: View) => void;
  readonly onOpenDocument?: (document: Document) => void;
  readonly onOpenSupplier?: (supplier: AccountId) => void;
  /** Opens a label in the program's document preview; without it no label is offered. */
  readonly onShowLabel?: (label: StockLabel) => void;
  /** Change it to read the card again (the program saved it, or another screen did). */
  readonly revision?: string | number;
  readonly testId?: string;
};

type Loaded<Document extends StockDocument, View extends StockItemView> = {
  readonly product: ProductId;
  readonly item: View;
  readonly page: StockItemMovementPage<Document>;
};

/** The card and its first movements, read again on each `round`; the next pages on request. */
const useStockCard = <
  Document extends StockDocument,
  View extends StockItemView,
>(
  api: StockItemApi<Document, View>,
  product: ProductId,
  revision: string | number | undefined
) => {
  const texts = useStockItemTexts();
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<Loaded<Document, View> | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [isLoadingMore, setLoadingMore] = useState(false);
  // The program may write its api inline: a new object is no reason to read again.
  const latest = useRef(api);
  useEffect(() => {
    latest.current = api;
  });
  useEffect(() => {
    let isLive = true;
    Promise.all([
      latest.current.view({ product }),
      latest.current.movements({ product }),
    ]).then(
      ([item, page]) => {
        if (!isLive) return;
        setLoaded({ product, item, page });
        setFailure(null);
      },
      (error: unknown) => {
        if (isLive) setFailure({ error });
      }
    );
    return () => {
      isLive = false;
    };
  }, [product, revision, round]);
  // A card read before stays on screen while it is read again, never another card's.
  const data = loaded?.product === product ? loaded : null;
  const more = async (from: Loaded<Document, View>): Promise<void> => {
    setLoadingMore(true);
    try {
      const next = await latest.current.movements({
        product,
        offset: from.page.rows.length,
      });
      const known = new Set(from.page.rows.map((row) => row.id));
      setLoaded((now) =>
        // Read again meanwhile: the fresh first page stands.
        now === from
          ? {
              ...from,
              page: {
                total: next.total,
                rows: [
                  ...from.page.rows,
                  ...next.rows.filter((row) => !known.has(row.id)),
                ],
              },
            }
          : now
      );
    } catch (error) {
      toast.error(errorText(error, texts));
    } finally {
      setLoadingMore(false);
    }
  };
  return {
    data,
    error: failure === null ? null : errorText(failure.error, texts),
    isLoadingMore,
    more,
    reload: () => {
      setFailure(null);
      setRound((value) => value + 1);
    },
  };
};

/**
 * A card's stock page: its state in the head (amber below the critical level), "Stok girişi" its
 * next step, its labels beside it, the tabs Özet, Stok and Hareketler. A card that keeps no stock
 * shows its summary alone.
 */
const StockItemPage = <
  Document extends StockDocument = StockDocument,
  View extends StockItemView = StockItemView,
>({
  product,
  api,
  term = STOCK_TERMS.product,
  hasShelves = true,
  warehouses = [],
  kinds = {},
  summary,
  tabs,
  actions,
  onEdit,
  onReceive,
  onOpenDocument,
  onOpenSupplier,
  onShowLabel,
  revision,
  back,
  activeTabId,
  onTabChange,
  testId = "stock-item",
}: StockItemPageProps<Document, View>): ReactElement => {
  const texts = useStockItemTexts();
  const say = sayWith(term);
  const readOnly = useReadOnly();
  const card = useStockCard(api, product, revision);
  const [ownTab, setOwnTab] = useState("summary");
  const [dialog, setDialog] = useState<
    "enter" | "settings" | "item-label" | "shelf-label" | null
  >(null);
  const close = (): void => setDialog(null);
  const saved = (): void => {
    close();
    card.reload();
  };
  const { data } = card;
  const navigation = {
    ...(back === undefined ? {} : { back }),
    activeTabId: activeTabId ?? ownTab,
    onTabChange: (id: string) => {
      setOwnTab(id);
      onTabChange?.(id);
    },
    onRetry: card.reload,
    testId,
  };
  if (data === null)
    return (
      <RecordPage
        {...navigation}
        title={term.one}
        isLoading={card.error === null}
        error={card.error}
        tabs={[{ id: "summary", label: texts.tabs.summary, content: null }]}
      />
    );

  const { item, page } = data;
  const { itemLabel, shelfLabel } = api;
  const isStocked = item.tracksStock;
  const words = texts.head;
  const receive = item.tracking === "none" ? undefined : onReceive;
  const blocked =
    readOnly?.tooltip ??
    (item.tracking === "none" || receive !== undefined
      ? undefined
      : say(words.trackedHint));
  const menu: MenuItem[] = [];
  // Read-only, a form still opens and shows what is kept; its own button says why it cannot save.
  if (isStocked) {
    if (itemLabel !== undefined && onShowLabel !== undefined)
      menu.push({
        id: "item-label",
        label: say(words.itemLabel),
        onSelect: () => setDialog("item-label"),
      });
    if (hasShelves && shelfLabel !== undefined && onShowLabel !== undefined)
      menu.push({
        id: "shelf-label",
        label: say(words.shelfLabel),
        onSelect: () => setDialog("shelf-label"),
      });
    menu.push({
      id: "settings",
      label: words.settings,
      onSelect: () => setDialog("settings"),
    });
  }
  if (onEdit !== undefined)
    menu.push({
      id: "edit",
      label: words.edit,
      onSelect: () => onEdit(item),
    });
  menu.push(...(actions?.(item) ?? []));

  const dialogProps = { item, term, onClose: close };
  return (
    <>
      <RecordPage
        {...navigation}
        title={item.name}
        meta={[
          item.brand,
          isStocked && item.belowCritical && item.critical !== null
            ? say(words.critical, {
                quantity: quantityText(item.critical, item.unit),
              })
            : null,
          say(words.code, { code: item.code }),
        ]
          .filter(Boolean)
          .join(" · ")}
        {...(isStocked
          ? {
              status: {
                label: say(words.inStock, {
                  quantity: quantityText(item.stock.onHand, item.unit),
                }),
                tone: item.belowCritical ? "warning" : "success",
              },
              nextStep: {
                label: receive === undefined ? words.enter : words.receive,
                onClick: () =>
                  receive === undefined ? setDialog("enter") : receive(item),
                ...(blocked === undefined
                  ? {}
                  : { isDisabled: true, disabledReason: blocked }),
              },
            }
          : {})}
        actions={menu}
        error={card.error}
        tabs={[
          {
            id: "summary",
            label: texts.tabs.summary,
            content: (
              <StockItemSummary
                item={item}
                hasShelves={hasShelves}
                {...(onOpenSupplier === undefined ? {} : { onOpenSupplier })}
              >
                {summary?.(item)}
              </StockItemSummary>
            ),
          },
          ...(isStocked
            ? [
                {
                  id: "stock",
                  label: texts.tabs.stock,
                  frame: "cards" as const,
                  content: (
                    <StockItemStock item={item} hasShelves={hasShelves} />
                  ),
                },
                {
                  id: "movements",
                  label: texts.tabs.movements,
                  count: page.total,
                  frame: "cards" as const,
                  content: (
                    <StockItemMovementTable<Document>
                      page={page}
                      tracking={item.tracking}
                      hasShelves={hasShelves}
                      hasWarehouses={warehouses.length > 1}
                      kinds={kinds}
                      {...(onOpenDocument === undefined
                        ? {}
                        : { onOpenDocument })}
                      onMore={() => void card.more(data)}
                      isLoadingMore={card.isLoadingMore}
                    />
                  ),
                },
              ]
            : []),
          ...(tabs?.(item) ?? []),
        ]}
      />
      {dialog === "enter" ? (
        <StockEntryDialog
          {...dialogProps}
          api={api}
          hasShelves={hasShelves}
          warehouses={warehouses}
          onSaved={saved}
        />
      ) : null}
      {dialog === "settings" ? (
        <StockSettingsDialog
          {...dialogProps}
          api={api}
          hasShelves={hasShelves}
          onSaved={saved}
        />
      ) : null}
      {dialog === "item-label" &&
      itemLabel !== undefined &&
      onShowLabel !== undefined ? (
        <ItemLabelDialog
          {...dialogProps}
          api={{ itemLabel }}
          onShowLabel={onShowLabel}
        />
      ) : null}
      {dialog === "shelf-label" &&
      shelfLabel !== undefined &&
      onShowLabel !== undefined ? (
        <ShelfLabelDialog
          {...dialogProps}
          api={{ settings: api.settings, shelfLabel }}
          onShowLabel={onShowLabel}
          onShelfSaved={card.reload}
        />
      ) : null}
    </>
  );
};

export { StockItemPage };
export type { StockItemPageProps };
