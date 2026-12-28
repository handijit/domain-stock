import type { FieldIssue } from "@handijitcom/data";
import { createStore, readCompany } from "@handijitcom/data/sqlite";
import type {
  DataContext,
  SqlConnection,
  SqlValue,
  Store,
} from "@handijitcom/data/sqlite";
import { instantToZonedTime } from "@handijitcom/date";
import type {
  ExpiryKind,
  IssueRule,
  ProductId,
  ProductKind,
  SerialFormat,
  TrackingKind,
  VariantId,
} from "@handijitcom/domain-product";

import {
  invalidFields,
  mergeStockTexts,
  MOVEMENT_KIND_RULES,
  SERIAL_FORMAT_RULES,
  StockError,
} from "@handijitcom/domain-stock";
import type {
  MovementKindRule,
  NegativeStockPolicy,
  SerialFormatRule,
  StockErrorCode,
  StockEvent,
  StockTextOverrides,
  StockTexts,
} from "@handijitcom/domain-stock";

import { STOCK_TABLES } from "./tables";

/** Options of `createStockService`. */
type StockServiceOptions = {
  /**
   * The negative stock policy (the engine's setting), read at every write; default `forbid`, as
   * 1.x shipped. Lots and serial numbers never go below zero, whatever it says.
   */
  negativeStock?: () => NegativeStockPolicy;
  /**
   * Whether a card counted in whole units (its unit shows no decimals: `adet`, `takım`) refuses a
   * fraction (`details.reason` `"wholeQuantity"`). Default false, as before the option.
   */
  wholeUnits?: boolean;
  /** The company's time zone for business days; default the company record's, else Istanbul. */
  timeZone?: string;
  /**
   * Told of every write inside its transaction (`@handijitcom/engine-kit`'s `events.emit` fits):
   * the engine refuses a warehouse or a location its documents name, and follows the ledger.
   */
  onEvent?: (event: StockEvent) => void;
  /** The program's words over `STOCK_TEXTS`. */
  texts?: StockTextOverrides;
  /**
   * Movement kinds a program or a sector package adds to the sixteen shipped ones
   * (`MOVEMENT_KIND_RULES`), by name: a set's assembly, a part's fitting (motor §4.13). A
   * shipped kind cannot be redefined; the table holds any kind, so no migration is needed.
   */
  movementKinds?: Readonly<Record<string, MovementKindRule>>;
  /**
   * Serial number formats a program or a sector package gives a check (`SERIAL_FORMAT_RULES` ships
   * `imei`), by the name a product's `serialFormat` holds (`@handijitcom/domain-product`'s
   * `serialFormats` adds the name to the card): a chassis number, an engine number. `free` and a
   * shipped format cannot be redefined; a format no rule names takes any number, as `free` does.
   */
  serialFormats?: Readonly<Record<string, SerialFormatRule>>;
};

/** A name a program gives a kind or a format: lower-case ASCII letters, digits and underscores. */
const RULE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** The shipped rules with the program's added, each checked; a shipped name is never replaced. */
const registry = <Rule extends object>(
  what: string,
  shipped: Readonly<Record<string, Rule>>,
  reserved: readonly string[],
  added: Readonly<Record<string, Rule>> | undefined,
  valid: (rule: Rule) => boolean
): ReadonlyMap<string, Rule> => {
  const map = new Map<string, Rule>(Object.entries(shipped));
  if (added === undefined) return map;
  if (typeof added !== "object" || added === null || Array.isArray(added))
    throw new TypeError(
      `createStockService: ${what}s are an object of rules by name`
    );
  for (const [name, rule] of Object.entries(added)) {
    if (!RULE_NAME.test(name))
      throw new TypeError(
        `createStockService: ${what} names are lower-case letters, digits and underscores, received ${JSON.stringify(name)}`
      );
    if (map.has(name) || reserved.includes(name))
      throw new TypeError(
        `createStockService: the ${what} ${name} is shipped and cannot be redefined`
      );
    if (typeof rule !== "object" || rule === null || !valid(rule))
      throw new TypeError(
        `createStockService: the ${what} ${name} has an invalid rule`
      );
    map.set(name, Object.freeze({ ...rule }));
  }
  return map;
};

const movementKindsOf = (
  added: StockServiceOptions["movementKinds"]
): ReadonlyMap<string, MovementKindRule> =>
  registry<MovementKindRule>(
    "movement kind",
    MOVEMENT_KIND_RULES,
    [],
    added,
    (rule) =>
      typeof rule.costed === "boolean" &&
      (rule.direction === undefined ||
        rule.direction === 1 ||
        rule.direction === -1) &&
      // A cost of its own comes in; an outbound movement leaves at the average.
      !(rule.costed && rule.direction === -1)
  );

const serialFormatsOf = (
  added: StockServiceOptions["serialFormats"]
): ReadonlyMap<string, SerialFormatRule> =>
  registry<SerialFormatRule>(
    "serial format",
    SERIAL_FORMAT_RULES,
    ["free"],
    added,
    (rule) =>
      typeof rule.check === "function" &&
      typeof rule.uniqueAcrossProducts === "boolean" &&
      (rule.inStock === undefined || typeof rule.inStock === "function")
  );

/** What the module reads of a variant and its product card (`@handijitcom/domain-product`'s tables). */
type VariantFacts = {
  variantId: VariantId;
  productId: ProductId;
  code: string;
  name: string;
  sku: string;
  kind: ProductKind;
  tracking: TrackingKind;
  expiryKind: ExpiryKind;
  issueRule: IssueRule;
  serialFormat: SerialFormat;
  /** Whether the card keeps stock (`@handijitcom/domain-product`'s `trackStock`; never a service). */
  trackStock: boolean;
  /** Whether it is kept in whole units only (`wholeUnits` and a unit without decimals). */
  wholeUnit: boolean;
};

/** What every part of the service shares. */
type Internals = {
  readonly data: DataContext;
  readonly db: SqlConnection;
  readonly texts: StockTexts;
  /** Every movement kind the service takes: the shipped ones and the program's. */
  readonly movementKinds: ReadonlyMap<string, MovementKindRule>;
  /** Every serial number format with a rule: the shipped ones and the program's. */
  readonly serialFormats: ReadonlyMap<string, SerialFormatRule>;
  readonly stores: {
    readonly warehouse: Store;
    readonly location: Store;
    readonly itemPolicy: Store;
    readonly lot: Store;
    readonly serial: Store;
    readonly reason: Store;
    readonly movement: Store;
    readonly serialEvent: Store;
    readonly reservation: Store;
  };
  readonly emit: (event: StockEvent) => void;
  readonly policy: () => NegativeStockPolicy;
  /** The company's business day of an instant (`YYYY-MM-DD`). */
  readonly dayOf: (instant: string) => string;
  /** The company's business day now. */
  readonly today: () => string;
  /** One row of a query, or undefined. */
  readonly get: <T>(sql: string, ...params: SqlValue[]) => T | undefined;
  /** Every row of a query. */
  readonly all: <T>(sql: string, ...params: SqlValue[]) => T[];
  /** Runs a statement; answers the rows it changed. */
  readonly run: (sql: string, ...params: SqlValue[]) => number;
  /** A refusal with its sentence (and the field it belongs to). */
  readonly fail: (
    code: StockErrorCode,
    message: string,
    field?: string
  ) => never;
  /**
   * Runs `ask` with a `refuse` that collects; answers the refusals as field issues
   * (`fallbackField` for one that names none).
   */
  readonly collect: (
    fallbackField: string,
    ask: (refuse: (message: string, field?: string) => void) => void
  ) => FieldIssue[];
  /** Throws the collected issues as one `CONFLICT` refusal, when there are any. */
  readonly refuseAll: (issues: readonly FieldIssue[], fallback: string) => void;
  /** A variant with its product's rules; undefined when it (or its card) is gone. */
  readonly variantFacts: (variantId: string) => VariantFacts | undefined;
};

const DEFAULT_TIME_ZONE = "Europe/Istanbul";

const makeInternals = (
  data: DataContext,
  options: StockServiceOptions
): Internals => {
  const texts = mergeStockTexts(options.texts);
  const movementKinds = movementKindsOf(options.movementKinds);
  const serialFormats = serialFormatsOf(options.serialFormats);
  const { db } = data;
  const store = (table: keyof typeof STOCK_TABLES): Store =>
    createStore(data, STOCK_TABLES[table]);
  const timeZone =
    options.timeZone ?? readCompany(data)?.time_zone ?? DEFAULT_TIME_ZONE;
  // The company's calendar day of an instant (data contract §5: "today" is the company's).
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone }).date;
  const get = <T>(sql: string, ...params: SqlValue[]) =>
    db.prepare(sql).get(...params) as T | undefined;
  const fail = (
    code: StockErrorCode,
    message: string,
    field?: string
  ): never => {
    throw new StockError(message, code, {
      fields: field === undefined ? [] : [{ field, message }],
    });
  };
  return {
    data,
    db,
    texts,
    movementKinds,
    serialFormats,
    stores: {
      warehouse: store("warehouse"),
      location: store("location"),
      itemPolicy: store("itemPolicy"),
      lot: store("lot"),
      serial: store("serial"),
      reason: store("reason"),
      movement: store("movement"),
      serialEvent: store("serialEvent"),
      reservation: store("reservation"),
    },
    emit: (event) => options.onEvent?.(event),
    policy: options.negativeStock ?? (() => "forbid"),
    dayOf,
    today: () => dayOf(data.now()),
    get,
    all: <T>(sql: string, ...params: SqlValue[]) =>
      db.prepare(sql).all(...params) as T[],
    run: (sql, ...params) => Number(db.prepare(sql).run(...params).changes),
    fail,
    collect: (fallbackField, ask) => {
      const issues: FieldIssue[] = [];
      ask((message, field) => {
        issues.push({ field: field ?? fallbackField, message });
      });
      return issues;
    },
    refuseAll: (issues, fallback) => {
      if (issues.length === 0) return;
      const error = invalidFields(issues, fallback);
      throw new StockError(error.message, "CONFLICT", { fields: error.fields });
    },
    variantFacts: (variantId) => {
      const row = get<{
        product_id: string;
        code: string;
        name: string;
        sku: string;
        kind: ProductKind;
        tracking: TrackingKind;
        expiry_kind: ExpiryKind;
        issue_rule: IssueRule;
        serial_format: SerialFormat;
        track_stock: number;
        decimals: number;
      }>(
        `SELECT v.product_id, p.code, p.name, v.sku, p.kind, p.tracking, p.expiry_kind, p.issue_rule, p.serial_format,
           p.track_stock, u.decimals
         FROM product_variant v JOIN product_product p ON p.id = v.product_id
         JOIN product_unit u ON u.id = p.base_unit_id
         WHERE v.id = ? AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
        variantId
      );
      return row === undefined
        ? undefined
        : {
            variantId,
            productId: row.product_id,
            code: row.code,
            name: row.name,
            sku: row.sku,
            kind: row.kind,
            tracking: row.tracking,
            expiryKind: row.expiry_kind,
            issueRule: row.issue_rule,
            serialFormat: row.serial_format,
            trackStock: row.track_stock === 1,
            wholeUnit: options.wholeUnits === true && row.decimals === 0,
          };
    },
  };
};

/** SQLite's 0 and 1 as a boolean. */
const bool = (value: unknown): boolean => value === 1;

/** A required text: trimmed, refused when empty. */
const required = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

export { bool, makeInternals, required };
export type { Internals, StockServiceOptions, VariantFacts };
