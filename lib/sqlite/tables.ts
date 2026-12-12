import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "stock_";

// The module's tables as `@handijitcom/data`'s table registry knows them (data contract §1, §14;
// stock extraction §3.2): each one's class, its columns with their types and scales, its folded
// business keys. The store, the sync and the export archive read these declarations;
// `STOCK_SCHEMA_SQL` makes the same tables.

const warehouse = defineTable({
  name: "stock_warehouse",
  prefix: PREFIX,
  class: "main",
  columns: {
    code: { type: "text", specName: "depo_kodu" },
    code_key: { type: "text", businessKey: "code" },
    name: { type: "text", specName: "depo_adi" },
    name_sort: { type: "text" },
    kind: { type: "text", specName: "depo_turu" },
    virtual_kind: { type: "text", nullable: true, specName: "sanal_tur" },
    is_addressed: { type: "boolean", specName: "adresli" },
    is_remote: { type: "boolean", specName: "uzak" },
    address: { type: "text", specName: "adres" },
    status: { type: "text", specName: "durum" },
    sort: { type: "integer" },
  },
  description:
    "A warehouse, a shop or a vehicle, or one of the four virtual warehouses (transit, custody, scrap, quarantine) that keep a fixed id.",
});

const location = defineTable({
  name: "stock_location",
  prefix: PREFIX,
  class: "main",
  columns: {
    warehouse_id: {
      type: "id",
      references: "stock_warehouse",
      specName: "depo_id",
    },
    code: { type: "text", specName: "raf_kodu" },
    code_key: { type: "text" },
    zone: { type: "text", specName: "bolge" },
    kind: { type: "text", specName: "raf_turu" },
    pick_order: { type: "integer", specName: "toplama_sirasi" },
    status: { type: "text", specName: "durum" },
    parent_id: {
      type: "id",
      nullable: true,
      references: "stock_location",
      specName: "ust_konum_id",
    },
  },
  description:
    "A location (shelf) of a warehouse with its kind; its code is unique in the warehouse among live locations.",
});

const itemPolicy = defineTable({
  name: "stock_item_policy",
  prefix: PREFIX,
  class: "main",
  columns: {
    variant_id: {
      type: "id",
      references: "product_variant",
      specName: "urun_id",
    },
    warehouse_id: {
      type: "id",
      references: "stock_warehouse",
      specName: "depo_id",
    },
    min_qty: {
      type: "integer",
      nullable: true,
      scale: "qty4",
      specName: "kritik_seviye",
    },
    max_qty: {
      type: "integer",
      nullable: true,
      scale: "qty4",
      specName: "azami_seviye",
    },
    order_multiple: {
      type: "integer",
      nullable: true,
      scale: "qty4",
      specName: "siparis_kati",
    },
    lead_days: { type: "integer", nullable: true, specName: "tedarik_suresi" },
    supplier_type: { type: "text", nullable: true },
    supplier_id: { type: "id", nullable: true, specName: "tedarikci_id" },
    default_location_id: {
      type: "id",
      nullable: true,
      references: "stock_location",
      specName: "varsayilan_raf_id",
    },
  },
  description:
    "A variant's reorder figures, lead time, supplier and default location in one warehouse.",
});

const lot = defineTable({
  name: "stock_lot",
  prefix: PREFIX,
  class: "main",
  columns: {
    product_id: {
      type: "id",
      references: "product_product",
      specName: "urun_id",
    },
    lot_no: { type: "text", specName: "lot_no" },
    lot_key: { type: "text" },
    supplier_lot_no: { type: "text", specName: "tedarikci_lot_no" },
    produced_on: { type: "date", nullable: true, specName: "uretim_tarihi" },
    expires_on: { type: "date", nullable: true, specName: "son_kullanma" },
    status: { type: "text", specName: "durum" },
    status_changed_at: { type: "instant", nullable: true },
    first_in: { type: "instant", specName: "ilk_giris" },
    unit_cost: { type: "integer", scale: "price4", specName: "birim_maliyet" },
  },
  description:
    "A lot of a product: its number (unique in the product among live lots), dates, state and first arrival.",
});

const serial = defineTable({
  name: "stock_serial",
  prefix: PREFIX,
  class: "main",
  columns: {
    variant_id: {
      type: "id",
      references: "product_variant",
      specName: "urun_id",
    },
    serial_no: { type: "text", specName: "seri_no" },
    serial_key: { type: "text" },
    second_no: { type: "text", specName: "ikinci_no" },
    lot_id: { type: "id", nullable: true, references: "stock_lot" },
    warranty_until: { type: "date", nullable: true, specName: "garanti_bitis" },
    unit_cost: { type: "integer", scale: "price4", specName: "birim_maliyet" },
  },
  description:
    "A serial number of a variant (an IMEI for an IMEI product); where it is comes from the ledger (stock_serial_state).",
});

const reason = defineTable({
  name: "stock_reason",
  prefix: PREFIX,
  class: "main",
  columns: {
    scope: { type: "text", specName: "kapsam" },
    name: { type: "text", specName: "neden" },
    name_key: { type: "text" },
    is_active: { type: "boolean", specName: "aktif" },
  },
  description:
    "Why stock moved (a scrap, a count difference, a return, an issue exception); the shipped ones keep a fixed id.",
});

const movement = defineTable({
  name: "stock_movement",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    occurred_at: { type: "instant", specName: "zaman" },
    date: { type: "date", specName: "tarih" },
    variant_id: {
      type: "id",
      references: "product_variant",
      specName: "urun_id",
    },
    warehouse_id: {
      type: "id",
      references: "stock_warehouse",
      specName: "depo_id",
    },
    location_id: {
      type: "id",
      nullable: true,
      references: "stock_location",
      specName: "raf_id",
    },
    lot_id: { type: "id", nullable: true, references: "stock_lot" },
    serial_id: { type: "id", nullable: true, references: "stock_serial" },
    direction: { type: "integer", specName: "yon" },
    quantity: { type: "integer", scale: "qty4", specName: "miktar" },
    entered_quantity: {
      type: "integer",
      scale: "qty4",
      specName: "girilen_miktar",
    },
    product_unit_id: {
      type: "id",
      nullable: true,
      references: "product_product_unit",
      specName: "birim_id",
    },
    unit_cost: { type: "integer", scale: "price4", specName: "birim_maliyet" },
    avg_cost_after: {
      type: "integer",
      scale: "price4",
      specName: "sonraki_ortalama_maliyet",
    },
    kind: { type: "text", specName: "hareket_turu" },
    source_type: { type: "text", nullable: true },
    source_id: { type: "id", nullable: true, specName: "belge_id" },
    source_line_id: { type: "id", nullable: true, specName: "belge_satir_id" },
    reason_id: { type: "id", nullable: true, references: "stock_reason" },
    is_manual: { type: "boolean", specName: "elle" },
    reverses_id: {
      type: "id",
      nullable: true,
      references: "stock_movement",
      specName: "ters_kayit_id",
    },
    attributed_warehouse_id: {
      type: "id",
      nullable: true,
      references: "stock_warehouse",
    },
    note: { type: "text", specName: "aciklama" },
    created_by: { type: "id", nullable: true, specName: "olusturan" },
    device_id: { type: "integer", nullable: true, local: true },
  },
  description:
    "The stock ledger: one row per movement of a variant in a warehouse, location and lot, never changed; a mistake is undone by a reversing row.",
});

const serialEvent = defineTable({
  name: "stock_serial_event",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    serial_id: { type: "id", references: "stock_serial" },
    status: { type: "text" },
    warehouse_id: { type: "id", nullable: true, references: "stock_warehouse" },
    location_id: { type: "id", nullable: true, references: "stock_location" },
    note: { type: "text" },
  },
  description:
    "A state of a serial number its movements alone do not tell (lost on the way, consumed in custody); the latest one after its last movement wins.",
});

const reservation = defineTable({
  name: "stock_reservation",
  prefix: PREFIX,
  class: "main",
  columns: {
    source_type: { type: "text" },
    source_id: { type: "id" },
    variant_id: { type: "id", references: "product_variant" },
    warehouse_id: { type: "id", references: "stock_warehouse" },
    quantity: { type: "integer", scale: "qty4", specName: "rezerv_miktar" },
    released_at: { type: "instant", nullable: true },
  },
  description:
    "What a source (a marketplace order line, a work order part) holds of a variant in a warehouse.",
});

const balance = defineTable({
  name: "stock_balance",
  prefix: PREFIX,
  class: "derived",
  columns: {
    variant_id: { type: "id" },
    warehouse_id: { type: "id" },
    location_key: { type: "text" },
    lot_key: { type: "text" },
    quantity: { type: "integer", scale: "qty4" },
    reserved: { type: "integer", scale: "qty4" },
  },
  key: ["variant_id", "warehouse_id", "location_key", "lot_key"],
  description:
    "On hand and reserved per variant, warehouse, location and lot ('' for none), from the ledger and the reservations.",
});

const summary = defineTable({
  name: "stock_summary",
  prefix: PREFIX,
  class: "derived",
  columns: {
    variant_id: { type: "id" },
    warehouse_id: { type: "id" },
    quantity: { type: "integer", scale: "qty4" },
    reserved: { type: "integer", scale: "qty4" },
    value: { type: "integer", scale: "kurus" },
    currency: { type: "text" },
  },
  key: ["variant_id", "warehouse_id"],
  description:
    "A variant's balances in one warehouse summed, with their value at the variant's average cost.",
});

const itemTotal = defineTable({
  name: "stock_item_total",
  prefix: PREFIX,
  class: "derived",
  columns: {
    variant_id: { type: "id" },
    product_id: { type: "id" },
    quantity: { type: "integer", scale: "qty4" },
    reserved: { type: "integer", scale: "qty4" },
    value: { type: "integer", scale: "kurus" },
    visible_quantity: { type: "integer", scale: "qty4" },
    visible_reserved: { type: "integer", scale: "qty4" },
    visible_value: { type: "integer", scale: "kurus" },
    currency: { type: "text" },
  },
  key: ["variant_id"],
  description:
    "A variant's totals over the real warehouses and over what the stock screen shows (real, transit, custody).",
});

const daily = defineTable({
  name: "stock_daily",
  prefix: PREFIX,
  class: "derived",
  columns: {
    date: { type: "date" },
    warehouse_id: { type: "id" },
    variant_id: { type: "id" },
    net: { type: "integer", scale: "qty4" },
    issued: { type: "integer", scale: "qty4" },
    consumed: { type: "integer", scale: "qty4" },
  },
  key: ["date", "warehouse_id", "variant_id"],
  description:
    "The ledger per business day, warehouse and variant: the net change, what sales took, what custody consumed.",
});

const itemCost = defineTable({
  name: "stock_item_cost",
  prefix: PREFIX,
  class: "derived",
  columns: {
    variant_id: { type: "id" },
    avg_cost: { type: "integer", scale: "price4" },
  },
  key: ["variant_id"],
  description:
    "A variant's weighted average cost now: its last movement's avg_cost_after.",
});

const serialState = defineTable({
  name: "stock_serial_state",
  prefix: PREFIX,
  class: "derived",
  columns: {
    serial_id: { type: "id" },
    status: { type: "text" },
    warehouse_id: { type: "id", nullable: true },
    location_id: { type: "id", nullable: true },
  },
  key: ["serial_id"],
  description:
    "Where a serial number is, from its movements and its recorded states.",
});

/** Every table of the module, in sync order (a referenced table before its referrers). */
const STOCK_TABLES = Object.freeze({
  warehouse,
  location,
  itemPolicy,
  lot,
  serial,
  reason,
  movement,
  serialEvent,
  reservation,
  balance,
  summary,
  itemTotal,
  daily,
  itemCost,
  serialState,
  schema: schemaTable(PREFIX),
});

export { STOCK_TABLES };
