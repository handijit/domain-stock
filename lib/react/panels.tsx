import { fillText, formatPct, formatPrice } from "@handijitcom/app-kit";
import { ContentCard, TableCard } from "@handijitcom/app-kit/react";
import type { Pct2, Price4 } from "@handijitcom/decimal";
import type { AccountId } from "@handijitcom/domain-product";
import type {
  StockDocument,
  StockItemMovement,
  StockItemMovementPage,
  StockItemView,
} from "@handijitcom/domain-stock";
import {
  Button,
  DataTable,
  formatDate,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  RecordLink,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";

import { quantityText, sayWith, useStockItemTexts } from "./words";

/** One kuruş in `Price4`. */
const KURUS = 100;
/** The currency costs are kept in (`averageCost`). */
const COST_CURRENCY = "TRY";

type FactProps = {
  readonly label: string;
  readonly value: string;
  readonly span?: 3 | 4;
  readonly onOpen?: (() => void) | undefined;
};

const Fact = ({ label, value, span = 4, onOpen }: FactProps): ReactElement => (
  <FormGridItem span={span}>
    <ReadOnlyValue
      label={label}
      value={value}
      {...(onOpen === undefined ? {} : { onOpen })}
    />
  </FormGridItem>
);

/** Props of `StockItemSummary`. */
type StockItemSummaryProps = {
  readonly item: StockItemView;
  /** False for a program that keeps no shelves. */
  readonly hasShelves?: boolean;
  readonly onOpenSupplier?: (supplier: AccountId) => void;
  /** The program's own facts of the card (`FormGridItem`s), after the prices. */
  readonly children?: ReactNode;
};

/** Özet: the card's code, prices, shelf, critical level and supplier. */
const StockItemSummary = ({
  item,
  hasShelves = true,
  onOpenSupplier,
  children,
}: StockItemSummaryProps): ReactElement => {
  const { fields, none, prices } = useStockItemTexts();
  const priceLabel = (label: string): string =>
    fillText(item.priceIncludesVat ? prices.withVat : prices.withoutVat, {
      label,
    });
  const price = (value: Price4 | null, currency = item.currency): string =>
    value === null ? none : formatPrice(value, currency);
  const { supplier } = item;
  return (
    <FormGrid>
      <Fact label={fields.code} value={item.code} />
      <Fact label={fields.brand} value={item.brand ?? none} />
      <Fact label={fields.unit} value={item.unit} />
      <Fact label={fields.barcode} value={item.barcode ?? none} />
      <Fact
        label={priceLabel(fields.purchasePrice)}
        value={price(item.purchasePrice)}
      />
      <Fact
        label={priceLabel(fields.salePrice)}
        value={price(item.salePrice)}
      />
      <Fact label={fields.vatRate} value={formatPct(item.vatRate as Pct2)} />
      {children}
      {item.tracksStock ? (
        <>
          <Fact
            label={fields.averageCost}
            // An average has more digits than anybody paid: it is read in whole kuruş.
            value={price(
              (Math.round(item.averageCost / KURUS) * KURUS) as Price4,
              COST_CURRENCY
            )}
          />
          {hasShelves ? (
            <Fact label={fields.shelf} value={item.shelf?.code ?? none} />
          ) : null}
          <Fact
            label={fields.critical}
            value={
              item.critical === null
                ? none
                : quantityText(item.critical, item.unit)
            }
          />
          <Fact
            label={fields.supplier}
            value={supplier?.name ?? none}
            onOpen={
              supplier === null || onOpenSupplier === undefined
                ? undefined
                : () => onOpenSupplier(supplier.id)
            }
          />
        </>
      ) : null}
    </FormGrid>
  );
};

/** Props of `StockItemStock`. */
type StockItemStockProps = {
  readonly item: StockItemView;
  /** False for a program that keeps no shelves: the table is by warehouse. */
  readonly hasShelves?: boolean;
};

/** Stok: on hand, reserved, on order, available; on hand per shelf, and per lot. */
const StockItemStock = ({
  item,
  hasShelves = true,
}: StockItemStockProps): ReactElement => {
  const texts = useStockItemTexts();
  const words = texts.stock;
  const { stock, unit } = item;
  const places = hasShelves ? words.byShelf : words.byWarehouse;
  const span = stock.onOrder === null ? 4 : 3;
  return (
    <>
      <ContentCard title={words.title} testId="stock-item-stock">
        <FormGrid>
          <Fact
            span={span}
            label={words.onHand}
            value={quantityText(stock.onHand, unit)}
          />
          <Fact
            span={span}
            label={words.reserved}
            value={quantityText(stock.reserved, unit)}
          />
          {stock.onOrder === null ? null : (
            <Fact
              span={span}
              label={words.onOrder}
              value={quantityText(stock.onOrder, unit)}
            />
          )}
          <Fact
            span={span}
            label={words.available}
            value={quantityText(stock.available, unit)}
          />
        </FormGrid>
      </ContentCard>
      <TableCard title={places}>
        <DataTable<StockItemView["locations"][number]>
          label={places}
          rows={item.locations}
          getRowKey={(_, index) => String(index)}
          emptyMessage={words.empty}
          columns={[
            ...(hasShelves
              ? [
                  {
                    key: "shelf",
                    label: texts.fields.shelf,
                    isAlwaysVisible: true,
                    render: (row: StockItemView["locations"][number]) =>
                      row.shelf ?? words.noShelf,
                  },
                ]
              : []),
            {
              key: "warehouse",
              label: words.warehouse,
              isAlwaysVisible: !hasShelves,
              render: (row) => row.warehouse,
            },
            {
              key: "onHand",
              label: words.onHand,
              isNumeric: true,
              readOnly: "computed",
              isAlwaysVisible: true,
              render: (row) => quantityText(row.onHand, unit),
            },
          ]}
        />
      </TableCard>
      {item.lots.length === 0 ? null : (
        <TableCard title={words.lots}>
          <DataTable<StockItemView["lots"][number]>
            label={words.lots}
            rows={item.lots}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: "lotNo",
                label: words.lotNo,
                isAlwaysVisible: true,
                render: (row) => row.lotNo,
              },
              {
                key: "expiresOn",
                label: words.expiresOn,
                isAlwaysVisible: true,
                render: (row) =>
                  row.expiresOn === null
                    ? texts.none
                    : formatDate(row.expiresOn),
              },
              {
                key: "status",
                label: words.lotStatus,
                render: (row) => texts.lotStatuses[row.status],
              },
              {
                key: "onHand",
                label: words.onHand,
                isNumeric: true,
                readOnly: "computed",
                isAlwaysVisible: true,
                render: (row) => quantityText(row.onHand, unit),
              },
            ]}
          />
        </TableCard>
      )}
    </>
  );
};

/** Props of `StockItemMovementTable`. */
type StockItemMovementTableProps<Document extends StockDocument> = {
  /** The movements read so far and how many there are in all. */
  readonly page: StockItemMovementPage<Document>;
  readonly tracking?: StockItemView["tracking"];
  readonly hasShelves?: boolean;
  /** Shows the warehouse of each movement (a program with several). */
  readonly hasWarehouses?: boolean;
  /** Names of the program's own movement kinds, over the shipped ones (`texts.kinds`). */
  readonly kinds?: Readonly<Record<string, string>>;
  readonly onOpenDocument?: (document: Document) => void;
  /** Reads the next movements; without it the table ends where the page does. */
  readonly onMore?: () => void;
  readonly isLoadingMore?: boolean;
};

/** Hareketler: a card's movements, the newest first, each with the document it came from. */
const StockItemMovementTable = <Document extends StockDocument>({
  page,
  tracking = "none",
  hasShelves = true,
  hasWarehouses = false,
  kinds = {},
  onOpenDocument,
  onMore,
  isLoadingMore = false,
}: StockItemMovementTableProps<Document>): ReactElement => {
  const texts = useStockItemTexts();
  const words = texts.movements;
  const names: Readonly<Record<string, string>> = { ...texts.kinds, ...kinds };
  type Row = StockItemMovement<Document>;
  const column = (
    key: string,
    label: string,
    render: (row: Row) => ReactNode,
    more: Partial<DataTableColumn<Row>> = {}
  ): DataTableColumn<Row> => ({ key, label, render, ...more });
  return (
    <TableCard
      {...(page.rows.length < page.total
        ? {
            footer: sayWith()(words.shown, {
              total: page.total,
              count: page.rows.length,
            }),
            ...(onMore === undefined
              ? {}
              : {
                  totals: (
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      isLoading={isLoadingMore}
                      onClick={onMore}
                    >
                      {words.more}
                    </Button>
                  ),
                }),
          }
        : {})}
    >
      <DataTable<Row>
        label={texts.tabs.movements}
        rows={page.rows}
        getRowKey={(row) => row.id}
        emptyMessage={words.empty}
        columns={[
          column("date", words.date, (row) => formatDate(row.date)),
          column(
            "kind",
            words.kind,
            (row) =>
              names[row.kind] ?? (row.direction > 0 ? words.in : words.out),
            { isAlwaysVisible: true }
          ),
          column(
            "quantity",
            words.quantity,
            (row) =>
              `${row.direction > 0 ? "+" : "−"}${quantityText(row.quantity)}`,
            { isNumeric: true, isAlwaysVisible: true, readOnly: "log" }
          ),
          ...(hasWarehouses
            ? [column("warehouse", words.warehouse, (row) => row.warehouse)]
            : []),
          ...(hasShelves
            ? [column("shelf", words.shelf, (row) => row.shelf ?? texts.none)]
            : []),
          ...(tracking === "lot"
            ? [column("lot", words.lot, (row) => row.lotNo ?? texts.none)]
            : []),
          ...(tracking === "serial"
            ? [
                column(
                  "serial",
                  words.serial,
                  (row) => row.serialNo ?? texts.none
                ),
              ]
            : []),
          column(
            "document",
            words.document,
            ({ document }) => {
              if (document === null) return texts.none;
              return onOpenDocument === undefined ? (
                document.label
              ) : (
                <RecordLink onOpen={() => onOpenDocument(document)}>
                  {document.label}
                </RecordLink>
              );
            },
            { isAlwaysVisible: true }
          ),
          column("note", words.note, (row) => row.note ?? texts.none),
        ]}
      />
    </TableCard>
  );
};

export { StockItemMovementTable, StockItemStock, StockItemSummary };
export type {
  StockItemMovementTableProps,
  StockItemStockProps,
  StockItemSummaryProps,
};
