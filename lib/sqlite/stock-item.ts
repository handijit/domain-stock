import { partLabelDocument, shelfLabelDocument } from "@handijitcom/barcode";
import type { LabelDocument } from "@handijitcom/barcode";
import { uniqueKey } from "@handijitcom/data";
import type { DataContext, SqlValue } from "@handijitcom/data/sqlite";
import { mulDiv } from "@handijitcom/decimal";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import type {
  AccountId,
  ProductDetail,
  ProductId,
  VariantId,
} from "@handijitcom/domain-product";
import type { ProductService } from "@handijitcom/domain-product/sqlite";

import {
  DEFAULT_ITEM_LABEL_SIZE,
  DEFAULT_SHELF_LABEL_SIZE,
  fillText,
  ITEM_LABEL_SIZES,
  mergeStockTexts,
  SHELF_LABEL_SIZES,
  shelfWords,
  STOCK_TERMS,
  StockError,
  termValues,
} from "@handijitcom/domain-stock";
import type {
  ItemLabelSize,
  LocationId,
  LotStatus,
  MovementId,
  MovementKind,
  ShelfLabelSize,
  StockDocument,
  StockDocumentQuery,
  StockErrorCode,
  StockItemEntryInput,
  StockItemMovementPage,
  StockItemMovementQuery,
  StockItemSettingsInput,
  StockItemView,
  StockLabel,
  StockTerm,
  StockTextOverrides,
  WarehouseId,
} from "@handijitcom/domain-stock";

import type { StockService } from "./service";

/** The currency costs are kept in. */
const COST_CURRENCY = "TRY";
/** %100 as `Pct2`. */
const WHOLE = 10_000;

/**
 * What a unit entered by hand costs: the purchase price without its VAT. Null when the card does
 * not say it in lira; the ledger then takes the average, which stays as it is.
 */
const entryCost = (
  card: ProductDetail,
  price: Price4 | null
): Price4 | null => {
  if (price === null || card.currency !== COST_CURRENCY) return null;
  return card.priceIncludesVat
    ? (mulDiv(price, WHOLE, WHOLE + card.vat.purchase.rate) as Price4)
    : price;
};

/** What `stockItem` needs from the engine around it. */
type StockItemOptions<Document extends StockDocument = StockDocument> = {
  /** The main warehouse, read at every call: the card's shelf and critical level are its. */
  warehouse: () => WarehouseId;
  /**
   * The documents behind a page of movements, asked for once per page: by movement, what the
   * page names and opens. A movement left out has none.
   */
  documentOf?: (
    movements: readonly StockDocumentQuery[]
  ) => ReadonlyMap<MovementId, Document>;
  /**
   * Stock came in by hand, told inside the entry's transaction: waiting lines may reserve it now.
   */
  onReceived?: (received: {
    variantId: VariantId;
    warehouseId: WarehouseId;
  }) => void;
  /** What is ordered and not received yet; left out, the card shows no order figure. */
  onOrder?: (variantId: VariantId) => Qty4;
  /** A supplier's name, null when there is none of that id; left out, no supplier is taken. */
  supplierName?: (supplier: AccountId) => string | null;
  /** What the program calls the card (`STOCK_TERMS`); default "Ürün". */
  term?: StockTerm;
  /** What an item label's bars carry; a card without a barcode carries its code. */
  labelCode?: "code" | "barcode";
  /** The label's `@font-face` rules (`@handijitcom/print`'s `documentFontCss`). */
  fontCss?: string;
  /** The program's words over `STOCK_TEXTS`. */
  texts?: StockTextOverrides;
};

/** A card's stock page, its labels and the stock column of its list. */
type StockItem<Document extends StockDocument = StockDocument> = {
  /** The card with its stock, settings, shelves and lots. */
  readonly view: (input: { product: ProductId }) => StockItemView;
  /** The card's movements with their documents, the newest first. */
  readonly movements: (
    query: StockItemMovementQuery
  ) => StockItemMovementPage<Document>;
  /** Sets the shelf, the critical level and the supplier; what is left out stays. */
  readonly settings: (input: StockItemSettingsInput) => void;
  /** Enters stock by hand as an opening movement, at the purchase price without VAT. */
  readonly enter: (input: StockItemEntryInput) => MovementId;
  /** The card's label, 50×30 mm unless `size` says otherwise, `count` copies (1 to 500, default 1). */
  readonly itemLabel: (input: {
    product: ProductId;
    count?: number;
    size?: ItemLabelSize;
  }) => StockLabel;
  /** The label of the card's shelf, 100×50 mm unless `size` says otherwise. */
  readonly shelfLabel: (input: {
    product: ProductId;
    size?: ShelfLabelSize;
  }) => StockLabel;
  /** On hand per card in the real warehouses: `productRecord`'s `onHand`. */
  readonly onHand: (
    products: readonly ProductId[]
  ) => ReadonlyMap<ProductId, Qty4>;
  /** The cards on hand below their critical level: a list's "critical" filter. */
  readonly belowCritical: () => ProductId[];
};

type MovementRow = {
  id: string;
  date: string;
  kind: string;
  direction: 1 | -1;
  quantity: number;
  warehouse: string;
  shelf: string | null;
  lot_no: string | null;
  serial_no: string | null;
  note: string;
  source_type: string | null;
  source_id: string | null;
  source_line_id: string | null;
};

const MAX_ROWS = 500;
const MAX_LABELS = 500;

/** On hand of a variant (alias `v`) in the real warehouses. */
const ON_HAND_SQL = `COALESCE((SELECT SUM(s.quantity) FROM stock_summary s
  JOIN stock_warehouse w ON w.id = s.warehouse_id
  WHERE s.variant_id = v.id AND w.kind <> 'virtual'), 0)`;

/**
 * A card's stock page over the card and the ledger (one variant per card, its first): what the
 * page shows, its movements, its settings, stock entered by hand, its labels. The engine puts
 * its channels around these functions and passes in what only it knows.
 */
const stockItem = <Document extends StockDocument = StockDocument>(
  context: DataContext,
  product: Pick<ProductService, "products">,
  stock: StockService,
  options: StockItemOptions<Document>
): StockItem<Document> => {
  const texts = mergeStockTexts(options.texts);
  const term = termValues(options.term ?? STOCK_TERMS.product);
  const all = <T>(sql: string, ...params: SqlValue[]): T[] =>
    context.db.prepare(sql).all(...params) as T[];
  const get = <T>(sql: string, ...params: SqlValue[]): T =>
    context.db.prepare(sql).get(...params) as T;

  const refuse = (
    code: StockErrorCode,
    reason: string,
    text: string,
    field?: string
  ): never => {
    const message = fillText(text, term);
    throw new StockError(message, code, {
      fields: field === undefined ? [] : [{ field, message }],
      details: { reason },
    });
  };

  type Head = { card: ProductDetail; variant: ProductDetail["variants"][0] };
  const headOf = (id: ProductId): Head => {
    const card =
      product.products.get(id) ??
      refuse("NOT_FOUND", "itemNotFound", texts.items.notFound, "product");
    return { card, variant: card.variants[0] as Head["variant"] };
  };
  const stockedHead = (id: ProductId): Head => {
    const head = headOf(id);
    if (!head.card.trackStock)
      refuse("WRONG_STATUS", "itemNotStocked", texts.items.notStocked);
    return head;
  };

  /** The variant's policy in a warehouse changed in the given parts, the others kept. */
  const savePolicy = (
    variantId: VariantId,
    warehouseId: WarehouseId,
    patch: {
      minQty?: Qty4 | null;
      supplierId?: AccountId | null;
      defaultLocationId?: LocationId | null;
    }
  ): void => {
    const policy = stock.policies.get(variantId, warehouseId);
    stock.policies.save({
      minQty: policy?.minQty ?? null,
      maxQty: policy?.maxQty ?? null,
      orderMultiple: policy?.orderMultiple ?? null,
      leadDays: policy?.leadDays ?? null,
      supplierId: policy?.supplierId ?? null,
      defaultLocationId: policy?.defaultLocationId ?? null,
      ...patch,
      variantId,
      warehouseId,
    });
  };

  /** A shelf by its code, as codes are compared (`a-01` is `A-01`), made when it is new. */
  const shelfNamed = (code: string, warehouseId: WarehouseId): LocationId => {
    const key = uniqueKey(code);
    return (
      stock.locations
        .list(warehouseId)
        .find((location) => uniqueKey(location.code) === key)?.id ??
      stock.locations.save({ id: null, warehouseId, code })
    );
  };

  const shelfOf = (variantId: VariantId): StockItemView["shelf"] => {
    const id = stock.policies.defaultLocation(variantId, options.warehouse());
    return id === null
      ? null
      : // A shelf a policy names is never removed.
        { id, code: (stock.locations.get(id) as { code: string }).code };
  };

  /** The cards whose shelf is this one, or that lie on it. */
  const itemsOnShelf = (shelf: LocationId): string[] =>
    all<{ id: string }>(
      `SELECT DISTINCT p.id FROM product_variant v JOIN product_product p ON p.id = v.product_id
       WHERE p.deleted_at IS NULL AND v.id IN (
         SELECT variant_id FROM stock_item_policy
           WHERE default_location_id = ? AND deleted_at IS NULL
         UNION SELECT variant_id FROM stock_balance WHERE location_key = ? AND quantity <> 0)`,
      shelf,
      shelf
    ).map((row) => row.id);

  const view: StockItem<Document>["view"] = ({ product: id }) => {
    const { card, variant } = headOf(id);
    const policy = stock.policies.get(variant.id, options.warehouse());
    const supplierId = policy?.supplierId ?? null;
    const supplierName =
      supplierId === null ? null : (options.supplierName?.(supplierId) ?? null);
    const { on_hand, reserved } = get<{ on_hand: number; reserved: number }>(
      `SELECT COALESCE(SUM(s.quantity), 0) AS on_hand, COALESCE(SUM(s.reserved), 0) AS reserved
       FROM stock_summary s JOIN stock_warehouse w ON w.id = s.warehouse_id
       WHERE s.variant_id = ? AND w.kind <> 'virtual'`,
      variant.id
    );
    const shelf = shelfOf(variant.id);
    const critical = policy?.minQty ?? null;
    return {
      id: card.id,
      version: card.version,
      variantId: variant.id,
      code: card.code,
      name: card.name,
      brand: card.brand === "" ? null : card.brand,
      kind: card.kind,
      unit: get<{ symbol: string }>(
        "SELECT symbol FROM product_unit WHERE id = ?",
        card.baseUnitId
      ).symbol,
      tracksStock: card.trackStock,
      tracking: card.tracking,
      currency: card.currency,
      salePrice: variant.salePrice,
      purchasePrice: variant.purchasePrice,
      priceIncludesVat: card.priceIncludesVat,
      averageCost: stock.averageCost(variant.id),
      vatRate: card.vat.sale.rate,
      barcode: card.barcodes[0]?.code ?? null,
      shelf,
      shelfItems: shelf === null ? 0 : itemsOnShelf(shelf.id).length,
      critical,
      supplier:
        supplierId === null || supplierName === null
          ? null
          : { id: supplierId, name: supplierName },
      stock: {
        onHand: on_hand as Qty4,
        reserved: reserved as Qty4,
        onOrder: options.onOrder?.(variant.id) ?? null,
        available: (on_hand - reserved) as Qty4,
      },
      belowCritical: critical !== null && on_hand < critical,
      locations: all<{
        warehouse: string;
        shelf: string | null;
        on_hand: number;
      }>(
        `SELECT w.name AS warehouse, l.code AS shelf, SUM(b.quantity) AS on_hand
         FROM stock_balance b JOIN stock_warehouse w ON w.id = b.warehouse_id
         LEFT JOIN stock_location l ON l.id = b.location_key
         WHERE b.variant_id = ? AND b.quantity <> 0 AND w.kind <> 'virtual'
         GROUP BY w.id, l.id ORDER BY w.name, w.id, l.code`,
        variant.id
      ).map((row) => ({
        warehouse: row.warehouse,
        shelf: row.shelf,
        onHand: row.on_hand as Qty4,
      })),
      lots: all<{
        id: string;
        lot_no: string;
        expires_on: string | null;
        status: LotStatus;
        on_hand: number;
      }>(
        `SELECT t.id, t.lot_no, t.expires_on, t.status, SUM(b.quantity) AS on_hand
         FROM stock_balance b JOIN stock_lot t ON t.id = b.lot_key
         JOIN stock_warehouse w ON w.id = b.warehouse_id
         WHERE b.variant_id = ? AND b.quantity <> 0 AND w.kind <> 'virtual'
         GROUP BY t.id ORDER BY t.expires_on IS NULL, t.expires_on, t.first_in, t.lot_no`,
        variant.id
      ).map((row) => ({
        id: row.id,
        lotNo: row.lot_no,
        expiresOn: row.expires_on,
        status: row.status,
        onHand: row.on_hand as Qty4,
      })),
    };
  };

  const movements: StockItem<Document>["movements"] = ({
    product: id,
    serial,
    offset = 0,
    limit = 200,
  }) => {
    if (!Number.isInteger(offset) || offset < 0)
      throw new TypeError(`stockItem.movements: invalid offset ${offset}`);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS)
      throw new TypeError(
        `stockItem.movements: limit is 1 to ${MAX_ROWS}, received ${limit}`
      );
    const { variant } = headOf(id);
    const [where, params] =
      serial === undefined
        ? ["m.variant_id = ?", [variant.id]]
        : ["m.variant_id = ? AND m.serial_id = ?", [variant.id, serial]];
    const rows = all<MovementRow>(
      `SELECT m.id, m.date, m.kind, m.direction, m.quantity, w.name AS warehouse, l.code AS shelf,
         t.lot_no, s.serial_no, m.note, m.source_type, m.source_id, m.source_line_id
       FROM stock_movement m JOIN stock_warehouse w ON w.id = m.warehouse_id
       LEFT JOIN stock_location l ON l.id = m.location_id
       LEFT JOIN stock_lot t ON t.id = m.lot_id
       LEFT JOIN stock_serial s ON s.id = m.serial_id
       WHERE ${where}
       ORDER BY m.date DESC, m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset
    );
    const queries = rows.flatMap((row): StockDocumentQuery[] =>
      row.source_type === null || row.source_id === null
        ? []
        : [
            {
              movementId: row.id,
              source: { type: row.source_type, id: row.source_id },
              sourceLineId: row.source_line_id,
            },
          ]
    );
    const documents =
      queries.length === 0 ? undefined : options.documentOf?.(queries);
    return {
      total: get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM stock_movement m WHERE ${where}`,
        ...params
      ).n,
      rows: rows.map((row) => ({
        id: row.id,
        date: row.date,
        kind: row.kind as MovementKind,
        direction: row.direction,
        quantity: row.quantity as Qty4,
        warehouse: row.warehouse,
        shelf: row.shelf,
        lotNo: row.lot_no,
        serialNo: row.serial_no,
        note: row.note === "" ? null : row.note,
        document: documents?.get(row.id) ?? null,
      })),
    };
  };

  const settings: StockItem<Document>["settings"] = ({
    product: id,
    shelf,
    critical,
    supplier,
  }) => {
    context.transaction(() => {
      const { variant } = stockedHead(id);
      if (
        supplier !== undefined &&
        supplier !== null &&
        (options.supplierName?.(supplier) ?? null) === null
      )
        refuse(
          "NOT_FOUND",
          "supplierNotFound",
          texts.items.supplierMissing,
          "supplier"
        );
      const warehouseId = options.warehouse();
      const code = shelf?.trim() ?? "";
      savePolicy(variant.id, warehouseId, {
        ...(critical === undefined ? {} : { minQty: critical }),
        ...(supplier === undefined ? {} : { supplierId: supplier }),
        ...(shelf === undefined
          ? {}
          : {
              defaultLocationId:
                code === "" ? null : shelfNamed(code, warehouseId),
            }),
      });
    });
  };

  const enter: StockItem<Document>["enter"] = (input) =>
    context.transaction(() => {
      const { card, variant } = stockedHead(input.product);
      if (card.tracking !== "none")
        refuse("WRONG_STATUS", "itemTracked", texts.items.tracked);
      const warehouseId = input.warehouse ?? options.warehouse();
      const own = stock.policies.defaultLocation(variant.id, warehouseId);
      const code = input.shelf?.trim() ?? "";
      const locationId = code === "" ? own : shelfNamed(code, warehouseId);
      // The first shelf it is put on becomes its shelf.
      if (locationId !== null && own === null)
        savePolicy(variant.id, warehouseId, { defaultLocationId: locationId });
      const [movement] = stock.post(input.source ?? null, [
        {
          variantId: variant.id,
          warehouseId,
          locationId,
          direction: 1,
          quantity: input.quantity,
          kind: "opening",
          unitCost: entryCost(card, variant.purchasePrice),
          isManual: true,
          note: input.note?.trim() ?? "",
        },
      ]);
      options.onReceived?.({ variantId: variant.id, warehouseId });
      return movement as MovementId;
    });

  /** A label document; a code the bars cannot carry is refused in the user's words. */
  const labelled = (
    words: string,
    render: (title: string) => LabelDocument
  ): StockLabel => {
    const title = fillText(words, term);
    try {
      const { html, widthMm, heightMm } = render(title);
      return { title, html, widthMm, heightMm };
    } catch (error) {
      // barcode's word for a code whose bars a scanner could not read on this size.
      if (error instanceof RangeError)
        return refuse("INVALID", "labelTooNarrow", texts.labels.narrow, "size");
      return refuse("INVALID", "labelCode", texts.labels.code);
    }
  };
  /** A size comes from a screen over a channel: one that is not made is refused in words. */
  const checkSize = (sizes: readonly string[], size: string): void => {
    if (!sizes.includes(size))
      refuse("INVALID", "labelSize", texts.labels.size, "size");
  };
  const fonts =
    options.fontCss === undefined ? {} : { fontCss: options.fontCss };

  const itemLabel: StockItem<Document>["itemLabel"] = ({
    product: id,
    count = 1,
    size = DEFAULT_ITEM_LABEL_SIZE,
  }) => {
    if (!Number.isInteger(count) || count < 1 || count > MAX_LABELS)
      refuse("INVALID", "labelCount", texts.labels.count, "count");
    checkSize(ITEM_LABEL_SIZES, size);
    const { card, variant } = headOf(id);
    const barcode =
      options.labelCode === "barcode" ? card.barcodes[0]?.code : undefined;
    return labelled(texts.labels.itemTitle, (title) =>
      partLabelDocument(
        {
          name: card.name,
          brand: card.brand,
          oemNo: card.codes.find((each) => each.kind === "oem")?.code ?? null,
          stockCode: barcode ?? card.code,
          shelf: shelfOf(variant.id)?.code ?? null,
        },
        { count, size, title, ...fonts }
      )
    );
  };

  const shelfLabel: StockItem<Document>["shelfLabel"] = ({
    product: id,
    size = DEFAULT_SHELF_LABEL_SIZE,
  }) => {
    checkSize(SHELF_LABEL_SIZES, size);
    const { variant } = headOf(id);
    const shelf =
      shelfOf(variant.id) ??
      refuse("WRONG_STATUS", "shelfMissing", texts.labels.shelfMissing);
    const items = itemsOnShelf(shelf.id);
    const [group] = all<{ name: string }>(
      `SELECT g.name FROM product_product p JOIN product_group g ON g.id = p.group_id
       WHERE p.id IN (SELECT value FROM json_each(?))
       GROUP BY g.id ORDER BY COUNT(*) DESC, g.name LIMIT 1`,
      JSON.stringify(items)
    );
    const count = fillText(texts.labels.shelfItems, {
      ...term,
      count: items.length,
    });
    return labelled(texts.labels.shelfTitle, (title) =>
      shelfLabelDocument(
        [
          {
            shelf: shelf.code,
            description: shelfWords(shelf.code, texts.labels.shelfWhere),
            // The count is worded here, with the program's word for the card.
            group: group === undefined ? count : `${group.name} · ${count}`,
            partCount: null,
            code: shelf.code,
          },
        ],
        { size, title, ...fonts }
      )
    );
  };

  return Object.freeze({
    view,
    movements,
    settings,
    enter,
    itemLabel,
    shelfLabel,
    onHand: (products: readonly ProductId[]) =>
      new Map(
        all<{ id: string; on_hand: number }>(
          `SELECT v.product_id AS id, SUM(${ON_HAND_SQL}) AS on_hand FROM product_variant v
           WHERE v.deleted_at IS NULL AND v.product_id IN (SELECT value FROM json_each(?))
           GROUP BY v.product_id`,
          JSON.stringify(products)
        ).map((row): [ProductId, Qty4] => [row.id, row.on_hand as Qty4])
      ),
    belowCritical: () =>
      all<{ id: string }>(
        `SELECT DISTINCT p.id FROM stock_item_policy i
         JOIN product_variant v ON v.id = i.variant_id JOIN product_product p ON p.id = v.product_id
         WHERE i.warehouse_id = ? AND i.min_qty IS NOT NULL AND i.deleted_at IS NULL
           AND v.deleted_at IS NULL AND p.deleted_at IS NULL AND p.track_stock = 1
           AND ${ON_HAND_SQL} < i.min_qty`,
        options.warehouse()
      ).map((row) => row.id),
  });
};

export { stockItem };
export type { StockItem, StockItemOptions };
