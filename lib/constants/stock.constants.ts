// The module's closed lists and shipped rows (stock extraction §3.2; Stok Takip Programı 1.0's
// lists). Every list a CHECK constraint holds is here once, for the schema, the service and the
// screens alike.

/** What a warehouse is: a building or a room, a shop, a vehicle, or one of the virtual ones. */
const WAREHOUSE_KINDS = ["warehouse", "store", "vehicle", "virtual"] as const;

/**
 * The virtual warehouses: goods on their way between two warehouses (`transit`), goods in
 * someone's custody (`custody`), goods written off (`scrap`), goods held back (`quarantine`).
 */
const VIRTUAL_KINDS = ["transit", "custody", "scrap", "quarantine"] as const;

/** What a location (shelf) is for. */
const LOCATION_KINDS = [
  "pick",
  "reserve",
  "receiving",
  "shipping",
  "return",
  "quarantine",
] as const;

/**
 * The location kinds whose stock is not for sale: a sale, a dispatch, a transfer or a custody
 * slip that names no location never takes from them (1.x `SELLABLE_SHELF_SQL`).
 */
const UNSELLABLE_LOCATION_KINDS = [
  "return",
  "quarantine",
  "receiving",
] as const;

/** A lot's state. Only `released` and `promotion` lots leave on a sale, dispatch or transfer. */
const LOT_STATUSES = [
  "pending",
  "released",
  "promotion",
  "blocked",
  "quarantine",
  "recalled",
  "destroyed",
] as const;

/** The lot statuses a sale, dispatch or transfer takes from. */
const ISSUABLE_LOT_STATUSES = ["released", "promotion"] as const;

/** Where a serial number is: in stock, in custody, or gone one of the ways it can go. */
const SERIAL_STATUSES = [
  "in_stock",
  "reserved",
  "sold",
  "in_custody",
  "in_service",
  "lost",
  "scrapped",
  "returned",
] as const;

/** The statuses of a serial number that is on hand somewhere (a warehouse or a custody). */
const HELD_SERIAL_STATUSES = ["in_stock", "in_custody"] as const;

/** What a reason explains. */
const REASON_SCOPES = [
  "scrap",
  "count",
  "return",
  "manual",
  "issue_exception",
  "transfer",
  "adjustment",
] as const;

/**
 * The movement kinds the ledger ships, exactly the sixteen of 1.x. A program or a sector package
 * adds its own with `createStockService`'s `movementKinds` (motor §4.13: a set's assembly, a
 * part's fitting); `stock_movement.kind` has no CHECK, so a new kind needs no migration, and the
 * service takes only the shipped ones and the program's.
 */
const MOVEMENT_KINDS = [
  "opening",
  "receipt",
  "issue",
  "purchase_return",
  "sales_return",
  "transfer_out",
  "transfer_in",
  "shelf_move",
  "count_surplus",
  "count_shortage",
  "scrap",
  "consumption",
  "custody_out",
  "custody_return",
  "adjustment_in",
  "adjustment_out",
] as const;

/**
 * The shipped inbound kinds that bring stock in at a cost of their own and so move the average
 * cost. A count surplus with a cost of its own is a program's kind (`movementKinds`).
 */
const COSTED_INBOUND_KINDS: ReadonlySet<string> = new Set([
  "opening",
  "receipt",
]);

/**
 * What each shipped movement kind is (`createStockService`'s `movementKinds` gives a program's own
 * the same shape): whether an inbound movement of it brings a cost of its own and so moves the
 * average cost (`COSTED_INBOUND_KINDS`). A shipped kind names no `direction`: 1.x's services wrote
 * most of them both ways (a scrap out of a shelf and into the scrap warehouse).
 */
const MOVEMENT_KIND_RULES: Readonly<
  Record<(typeof MOVEMENT_KINDS)[number], { readonly costed: boolean }>
> = Object.freeze(
  Object.fromEntries(
    MOVEMENT_KINDS.map((kind) => [
      kind,
      Object.freeze({ costed: COSTED_INBOUND_KINDS.has(kind) }),
    ])
  ) as Record<(typeof MOVEMENT_KINDS)[number], { readonly costed: boolean }>
);

/** What happens when an outbound movement would take stock below zero. */
const NEGATIVE_STOCK_POLICIES = ["forbid", "warn", "allow"] as const;

/** A record's state: active, or kept for its history but no longer offered. */
const STATUSES = ["active", "passive"] as const;

/** The shipped virtual warehouses, in shipping order (1.x migration 1). */
const VIRTUAL_WAREHOUSES = [
  { kind: "transit", code: "YOLDA", name: "Yolda", sort: 900 },
  { kind: "custody", code: "ZIMMET", name: "Zimmette", sort: 901 },
  { kind: "scrap", code: "FIRE", name: "Fire", sort: 902 },
  { kind: "quarantine", code: "KARANTINA", name: "Karantina", sort: 903 },
] as const;

/**
 * The shipped reasons, in the order 1.x seeded them: migration 1 (ids 1–20), then 3, 18 and 20.
 * A shipped reason keeps a fixed id made of its scope and name.
 */
const SEED_REASONS: readonly (readonly [
  (typeof REASON_SCOPES)[number],
  string,
])[] = [
  ["count", "Sayım hatası"],
  ["count", "Kayıp"],
  ["count", "Hırsızlık"],
  ["count", "Kayıt dışı giriş"],
  ["count", "Hatalı mal kabul"],
  ["count", "Hatalı sevk"],
  ["scrap", "Hasarlı"],
  ["scrap", "Son kullanma tarihi geçti"],
  ["scrap", "Bozuldu"],
  ["scrap", "Kırıldı"],
  ["return", "Hatalı ürün"],
  ["return", "Müşteri vazgeçti"],
  ["return", "Hasarlı geldi"],
  ["manual", "Barkod okunmadı"],
  ["manual", "Etiket yok"],
  ["transfer", "Yolda kayıp"],
  ["transfer", "Hasarlı teslim"],
  ["transfer", "Eksik sevk"],
  ["adjustment", "Açılış düzeltmesi"],
  ["adjustment", "Diğer"],
  ["scrap", "Kayıp"],
  ["scrap", "Zimmette hasar gördü"],
  ["issue_exception", "Müşteri isteği"],
  ["issue_exception", "Raf erişimi"],
  ["issue_exception", "Hasarlı ambalaj"],
  ["issue_exception", "Diğer"],
  ["return", "Tedarikçi geri çağırdı"],
  ["return", "Siparişe uymuyor"],
  ["return", "Son kullanma tarihi geçti"],
];

/** The polymorphic type of a supplier reference (data contract §2: `<short name>.<entity>`). */
const ACCOUNT_TYPE = "party.account";

/** One unit of a serial-tracked item, in `Qty4`: a serial number is always exactly one. */
const ONE_UNIT = 10_000;

/** IMEI numbers (3GPP TS 23.003): 14 digits and a Luhn check digit, 15 in all. */
const IMEI_LENGTH = 15;

/** The sizes an item label is made in, width × height in millimetres (`barcode`'s part label). */
const ITEM_LABEL_SIZES = ["40x30", "50x30", "60x40", "100x50"] as const;
/** The sizes a shelf label is made in (`barcode`'s shelf label). */
const SHELF_LABEL_SIZES = ["40x30", "60x40", "100x50"] as const;
/** The size a label is made in when none is asked for. */
const DEFAULT_ITEM_LABEL_SIZE = "50x30";
const DEFAULT_SHELF_LABEL_SIZE = "100x50";

export {
  ACCOUNT_TYPE,
  COSTED_INBOUND_KINDS,
  DEFAULT_ITEM_LABEL_SIZE,
  DEFAULT_SHELF_LABEL_SIZE,
  HELD_SERIAL_STATUSES,
  IMEI_LENGTH,
  ISSUABLE_LOT_STATUSES,
  ITEM_LABEL_SIZES,
  LOCATION_KINDS,
  LOT_STATUSES,
  MOVEMENT_KIND_RULES,
  MOVEMENT_KINDS,
  NEGATIVE_STOCK_POLICIES,
  ONE_UNIT,
  REASON_SCOPES,
  SEED_REASONS,
  SERIAL_STATUSES,
  SHELF_LABEL_SIZES,
  STATUSES,
  UNSELLABLE_LOCATION_KINDS,
  VIRTUAL_KINDS,
  VIRTUAL_WAREHOUSES,
  WAREHOUSE_KINDS,
};
