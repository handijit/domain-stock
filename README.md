# @handijitcom/domain-stock

> Formerly `@handijit/domain-stock` 0.2.0 (unpublished); see [Migrating](#migrating-from-handijitdomain-stock).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-stock.svg)](https://www.npmjs.com/package/@handijitcom/domain-stock)
[![npm downloads](https://img.shields.io/npm/dm/@handijitcom/domain-stock.svg)](https://www.npmjs.com/package/@handijitcom/domain-stock)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-stock.svg)](./LICENSE)

The one stock ledger of Han Dijit's desktop programs (package catalog Ç9: every engine that keeps
stock keeps it here), in plain TypeScript on `@handijitcom/data`'s contract layer, beside
`@handijitcom/domain-product`'s product card: **warehouses** (a vehicle's too, and the four
virtual ones on fixed ids), **locations** in a tree with their kinds, **lots** and **serial
numbers** (IMEI included), an append-only **movement ledger** with reversing rows, **balances and
summaries** kept in the movement's own transaction, **reservations**, the **weighted average
cost** with its reversal rule, the **negative stock policy**, what may be **sold**, issue
**allocation** (FEFO, FIFO, free), **reorder settings** (the critical level) per warehouse, the
**count core**, keyset stock **queries**, a **goods receipt**'s stock half, a card's **stock page** with
its **labels** (functions and screens) and a randomized **invariant checker**. It is the
service engine's `parts` module's ledger (engine-service-and-work-order §2, §3.2): depot, vehicle
depot, reservation, transfer, serial and lot, critical level.

- **On the data contract.** Every table is declared with its class (`defineTable`): main tables
  and the ledger keyed by UUIDv7, written through data's record store and journal; quantities
  `Qty4`, costs `Price4`, values `Kurus` with their `currency`; codes, lot numbers, serial numbers
  and reason names unique among live rows by their folded keys, never `COLLATE NOCASE`. A
  movement is never changed: a mistake is undone by a reversing row. The derived tables are never
  synced and are rebuilt from the ledger at will.
- **No dependencies.** Peers: `@handijitcom/barcode`, `@handijitcom/data`, `@handijitcom/date`,
  `@handijitcom/decimal`, `@handijitcom/domain-product`, `@handijitcom/tr`; for `/react` alone
  (optional) `@handijitcom/app-kit`, `@handijitcom/ui`, `react`.
- **Four entries by environment**: `@handijitcom/domain-stock` (pure: ids, model, inputs, closed
  lists, the shipped rows, `StockError`, the sentences, the average cost and its reversal, a stock
  value, the IMEI check), `@handijitcom/domain-stock/sqlite` (tables, migration, the service face;
  no Node import of its own, the connection comes with the host's data context),
  `@handijitcom/domain-stock/react` (a card's stock page, its dialogs) and
  `@handijitcom/domain-stock/testing` (`ledgerInvariants`, every promise of the ledger checked
  with SQL of its own, and a seeded generator).
- **Behaviour of Stok Takip 1.0, kept**: the ledger's post and reversal with its average rules,
  the shortages of a reversal, the serial number states, `available`, `sellable`, the shelf move,
  the allocation of a sale, a transfer, a custody slip and a supplier return, the lot rules of an
  issue, the quarantine of expired use-by lots, the summaries and the daily table, `verify` with
  repair. 1.0's ledger tests are ported at the ledger's level, and 1.0's randomized invariant test
  runs against the package.
- **183 tests, 100 % coverage** of statements, branches, functions and lines, on real SQLite;
  seeded random worlds checked by `ledgerInvariants` after every step under each policy; the
  packed tarball installed and run in a clean project (ES modules and CommonJS).
- **Size** (gzip, unminified ESM): 7.4 kB pure, 42.4 kB `sqlite`, 8.5 kB `react`, 3.4 kB `testing`.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Tables](#tables)
- [Indexes of the ledger](#indexes-of-the-ledger)
- [API reference](#api-reference)
- [Events](#events)
- [Semantics](#semantics)
- [Known limits](#known-limits)
- [Migrating from @handijit/domain-stock](#migrating-from-handijitdomain-stock)
- [Bundle size](#bundle-size)
- [TypeScript](#typescript)
- [Merged cards](#merged-cards)
- [Contributing](#contributing)
- [Releasing](#releasing)
- [License](#license)

## Requirements

| Entry                               | Runs in                                 | Needs                                                                                                                                                                          |
| ----------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@handijitcom/domain-stock`         | anywhere (main, data process, renderer) | `@handijitcom/data` ^2.0.0, `@handijitcom/decimal` ^1.0.0, `@handijitcom/domain-product` ^4.0.0 (types)                                                                        |
| `@handijitcom/domain-stock/sqlite`  | the process that owns the database      | the above, `@handijitcom/barcode` ^2.4.0, `@handijitcom/date` ^1.0.0, `@handijitcom/tr` ^1.1.0; a data context over the program's connection, the card's tables migrated first |
| `@handijitcom/domain-stock/react`   | the program's window                    | `@handijitcom/app-kit` ^7.1.0 or ^8, `@handijitcom/ui` ^4.14.0, `react` ^19 and the first row                                                                                  |
| `@handijitcom/domain-stock/testing` | a test runner                           | the above                                                                                                                                                                      |

Node.js 24 or later (or Electron's utility process, where node:sqlite works).

## Installation

```sh
npm install @handijitcom/domain-stock @handijitcom/domain-product @handijitcom/barcode @handijitcom/data @handijitcom/date @handijitcom/decimal @handijitcom/tr
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import {
  createProductService,
  migrateProductSchema,
} from "@handijitcom/domain-product/sqlite";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";

const db = new DatabaseSync(path);
migrateDataTables(db);
migrateProductSchema(db);
migrateStockSchema(db); // stock_* tables, the virtual warehouses and the reasons on fixed ids
const context = createDataContext(db, { actor: () => session.userId });

let stock;
const product = createProductService(context, {
  companyRate: () => 2000, // the company's VAT rate now; null in a program without VAT
  onEvent: (event) => stock.onProductEvent(event), // the ledger answers the card's events
});
stock = createStockService(context, {
  negativeStock: () => settings.negativeStock, // "forbid" | "warn" | "allow"
  onEvent: (event) => engine.events.emit(event),
});

const main = stock.warehouses.save({ id: null, code: "MRK", name: "Merkez" });
const receipt = { type: "commercialdocument.document", id: documentId };
stock.post(receipt, [
  {
    variantId,
    warehouseId: main,
    direction: 1,
    quantity: 600_000, // 60 units, Qty4
    unitCost: 100_000, // 10 TL, Price4
    kind: "receipt",
  },
]);
const parts = stock.allocate({
  variantId,
  warehouseId: main,
  quantity: 70_000,
  sellableOnly: true,
}).parts;
stock.post(
  { type: "workorder.work_order", id: workOrderId },
  parts.map((part) => ({
    variantId,
    warehouseId: main,
    locationId: part.locationId,
    lotId: part.lotId,
    direction: -1,
    quantity: part.quantity,
    kind: "issue",
  })),
  { allowNegative: true } // under "warn": the user confirmed going below zero
);
stock.reverse(receipt); // refused if it would take stock below zero under the policy
```

A goods receipt and a card's stock page:

```ts
import { STOCK_TERMS } from "@handijitcom/domain-stock";
import { stockItem } from "@handijitcom/domain-stock/sqlite";

stock.goods.check(lines); // before the engine makes the document
const { received } = stock.goods.receive({ source, date, lines });

const items = stockItem(context, product, stock, {
  warehouse: () => settings.mainWarehouse,
  term: STOCK_TERMS.part, // "Parça"; default "Ürün"
  documentOf: (movements) => documentsOf(movements), // Map of movement id → { label, … }
  onReceived: ({ variantId, warehouseId }) =>
    retryReservations(variantId, warehouseId),
  supplierName: (id) => party.accounts.get(id)?.name ?? null,
  fontCss, // @handijitcom/print's documentFontCss
});
const record = productRecord(context, product, { onHand: items.onHand });
```

```tsx
import { StockItemPage } from "@handijitcom/domain-stock/react";

<StockItemPage
  product={id}
  term={STOCK_TERMS.part}
  api={api} // the program's channels: view, movements, enter, settings, suppliers, labels
  back={{ label: "Parça ve stok", onClick: toList }}
  onOpenDocument={(document) => navigate(document)}
  onShowLabel={(label) => preview(label)}
/>;
```

For an engine's migration chain, `STOCK_MODULE` (same entry) declares the module as
`@handijitcom/engine-kit`'s `defineEngineModule` takes it: `stock`, layer `domain`, its tables and
steps, after `product`.

## Tables

Class (data contract §2): **A** main, **D** ledger, **T** derived, **Y** auxiliary.

| Table                | Class | What                                                                                                  |
| -------------------- | ----- | ----------------------------------------------------------------------------------------------------- |
| `stock_warehouse`    | A     | A warehouse, shop or vehicle, or one of the four virtual ones (fixed ids); `name_sort` by `sortKeyTr` |
| `stock_location`     | A     | A location (shelf) of a warehouse with its kind, in a tree; its code unique in the warehouse          |
| `stock_item_policy`  | A     | A variant's minimum, maximum, order multiple, lead time, supplier and default location in a warehouse |
| `stock_lot`          | A     | A lot of a product: number (unique in the product), dates, state, first arrival, unit cost            |
| `stock_serial`       | A     | A serial number of a variant (unique in the variant); where it is lives in `stock_serial_state`       |
| `stock_reason`       | A     | Why stock moved (scrap, count, return, manual, issue exception, transfer, adjustment)                 |
| `stock_movement`     | D     | The ledger: one row per movement, never changed; a reversing row names the one it undoes              |
| `stock_serial_event` | D     | A serial number's state its movements do not tell (lost on the way, consumed in custody)              |
| `stock_reservation`  | A     | What a source (a work order line, a marketplace order line) holds of a variant in a warehouse         |
| `stock_balance`      | T     | On hand and reserved per variant, warehouse, location and lot (`''` for none)                         |
| `stock_summary`      | T     | A variant's balances in a warehouse summed, with their value at its average cost                      |
| `stock_item_total`   | T     | A variant's totals over the real warehouses and over the visible ones (real, transit, custody)        |
| `stock_daily`        | T     | The ledger per business day, warehouse and variant: net, sold, consumed                               |
| `stock_item_cost`    | T     | A variant's average cost now: its last movement's `avg_cost_after`                                    |
| `stock_serial_state` | T     | Where a serial number is                                                                              |
| `stock_schema`       | Y     | The module's schema version (1)                                                                       |

Local column: `stock_movement.device_id` (this installation's device number). Polymorphic
references (data contract §2, `<short name>.<entity>`): `stock_movement.source_type`/`source_id`
and `stock_reservation.source_type`/`source_id` (the caller's document, such as
`workorder.work_order`), the supplier of `stock_item_policy` (`party.account`). Foreign keys go in
the dependency's direction only: `product_variant`, `product_product`, `product_product_unit`.
`stock_movement.kind` has no CHECK: a program adds movement kinds with `movementKinds` without a
migration, and the service takes only the shipped sixteen and those.

## Indexes of the ledger

Every index of `stock_movement` carries a query (stock extraction §9):

| Index                                                                    | Query                                                                      |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `(created_at, id)`                                                       | The newest movements; the count's mark                                     |
| `(variant_id, created_at, id)`                                           | A variant's movements, the average before a movement, a stock card         |
| `(warehouse_id, created_at, id)`                                         | A warehouse's movements after a count's mark                               |
| `(source_type, source_id)`                                               | A document's movements: reversal, shortages                                |
| `(serial_id, created_at)`                                                | A serial number's place, history and guard                                 |
| `(lot_id)`, `(location_id)`, `(product_unit_id)`                         | Whether a lot, location or product unit was used                           |
| `(reverses_id)`                                                          | Whether a movement is reversed                                             |
| `(date, kind, variant_id, warehouse_id, direction, quantity, unit_cost)` | A period read from one covering index (the engine's ABC and trend reports) |
| `(kind, direction, variant_id, date)`                                    | The last inflow and outflow of each item (slow movers)                     |

## API reference

### Pure (`@handijitcom/domain-stock`)

Closed lists (`WAREHOUSE_KINDS`, `VIRTUAL_KINDS`, `LOCATION_KINDS`, `UNSELLABLE_LOCATION_KINDS`,
`LOT_STATUSES`, `ISSUABLE_LOT_STATUSES`, `SERIAL_STATUSES`, `HELD_SERIAL_STATUSES`,
`REASON_SCOPES`, `MOVEMENT_KINDS`, `COSTED_INBOUND_KINDS`, `NEGATIVE_STOCK_POLICIES`, `STATUSES`),
the shipped kinds' rules (`MOVEMENT_KIND_RULES`) and the IMEI's serial format rule
(`SERIAL_FORMAT_RULES`), shipped rows (`VIRTUAL_WAREHOUSES`, `SEED_REASONS`), `ONE_UNIT`,
`IMEI_LENGTH`, `ACCOUNT_TYPE`; `StockError` (the data contract's `INVALID`, `NOT_FOUND`,
`CONFLICT`, `WRONG_STATUS`, `BLOCKED`; data's `ServiceError`), `isStockError`, `reviveStockError`, `invalidFields`;
`STOCK_TEXTS`, `mergeStockTexts`, `fillText`; `averageIn`, `averageOut`, `stockValue`,
`imeiProblem`, `imeiMessage`, `isValidImei`, `allocationKey`; `STOCK_TERMS` (what a program calls
the card), `termValues`, `shelfWords`; the types of ids, model, inputs and
events.

### SQLite (`@handijitcom/domain-stock/sqlite`)

`createStockService(context, { negativeStock?, wholeUnits?, timeZone?, onEvent?, texts?, movementKinds?, serialFormats? })`
answers the parts below. With `wholeUnits` a card whose unit shows no decimals (`adet`) refuses a
fraction (`INVALID` on `quantity`, `details.reason` `"wholeQuantity"`); one left over from before may
still be evened out. `movementKinds` adds movement kinds by name, each `{ costed, direction? }`
(a costed kind brings its own cost in and moves the average; a kind with a `direction` always goes
that way, its reversal the other way; a costed kind never goes out only). `serialFormats` gives a
format the card names (`@handijitcom/domain-product`'s `serialFormats`) its check,
`{ check(value, texts), uniqueAcrossProducts, inStock? }`. Names are lower-case
(`[a-z][a-z0-9_]{0,39}`); a shipped kind, `free` and `imei` cannot be redefined.

| Part         | Members                                                                                                                                                                                                                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `warehouses` | `list({ includeVirtual })`, `get`, `save`, `remove`, `virtual(kind)`                                                                                                                                                                                                                                            |
| `locations`  | `list(warehouseId)`, `get`, `save`, `createRange`, `remove`, `move`                                                                                                                                                                                                                                             |
| `policies`   | `get`, `list`, `save`, `defaultLocation`                                                                                                                                                                                                                                                                        |
| `reasons`    | `list(scope?)`, `get`, `save`                                                                                                                                                                                                                                                                                   |
| `lots`       | `get`, `find`, `list`, `getOrCreate`, `setStatus`, `quarantineExpired(today?)`, `issuable`, `statusWord`, `firstIssuable`, `leavesLater`, `minExpiresOn`                                                                                                                                                        |
| `serials`    | `get`, `find`, `findInStock(variantId, warehouseId, serialNo)`, `list`, `inboundProblem`, `register`, `recordState`, `locationOf`, `history`, `available`, `reversalConflicts`                                                                                                                                  |
| ledger       | `post(source, movements, { allowNegative })`, `reverse(source, { allowNegative, onlyLatest })`, `isSuperseded(source)`, `reversalShortages`, `reserve`, `release`, `reservation`, `reservations`, `available`, `sellable`, `unsellableLocation`, `onHand`, `averageCost`, `movement`, `movementsOf`, `allocate` |
| `count`      | `mark`, `isAfter`, `snapshot`, `movementsSince`, `difference`                                                                                                                                                                                                                                                   |
| `goods`      | `check(lines)`, `receive({ source, date?, lines })`                                                                                                                                                                                                                                                             |
| `queries`    | `status` (keyset), `totals`, `movements` (keyset, running balance), `byLot`, `daily`, `slowMovers`                                                                                                                                                                                                              |
| upkeep       | `verify(repair)`, `rebuild(variantIds?)`, `onProductEvent`, `movementKind(kind)` (its rule, or null)                                                                                                                                                                                                            |

`stockItem(context, product, stock, { warehouse, documentOf?, onReceived?, onOrder?, supplierName?, term?, labelCode?, fontCss?, texts? })`
answers a card's stock page (one variant per card, its first):

| Function                                                                  | What                                                                                                                          |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `view({ product })`                                                       | The card, its stock over the real warehouses, shelf, critical level, supplier, places, lots                                   |
| `movements({ product, offset?, limit? })`                                 | Newest first with their documents, 200 at a time (500 at most), and the total                                                 |
| `settings({ product, shelf?, critical?, supplier? })`                     | Sets what is given, keeps the rest; a new shelf code makes the shelf                                                          |
| `enter({ product, quantity, shelf?, note?, warehouse?, source? })`        | Stock by hand (`opening`); with a `source`, `reverse(source)` takes it back                                                   |
| `itemLabel({ product, count?, size? })`, `shelfLabel({ product, size? })` | The labels as `{ title, html, widthMm, heightMm }`: `ITEM_LABEL_SIZES` (50×30 mm by default), `SHELF_LABEL_SIZES` (100×50 mm) |
| `onHand(productIds)`, `belowCritical()`                                   | A list's stock column (`productRecord`'s `onHand`) and its critical filter                                                    |

Also: `migrateStockSchema`, `stockSchemaVersion`, `STOCK_TABLES`, `STOCK_SCHEMA_SQL`,
`STOCK_SCHEMA_STEPS`, `STOCK_SCHEMA_VERSION`, `virtualWarehouseId`, `seedReasonId`, `SEED_IDS`,
`SELLABLE_LOCATION_SQL`.

### React (`@handijitcom/domain-stock/react`)

`StockItemPage` is the whole page: Özet, Stok and Hareketler, "Stok girişi", "Stok ayarları" and the
label dialogs, over an `api` of the program's channels (`StockItemApi`). The program adds its own
facts (`summary`), `tabs`, `actions` and movement `kinds`, leaves shelves out with
`hasShelves={false}`, names its `warehouses` when it has several and changes `revision` to have the
card read again. `onReceive` opens the program's goods receipt from a serial or lot tracked card. Özet says whether the two prices are with their VAT (the card's `priceIncludesVat`)
and that the average cost is without it. Its parts stand alone too: `StockItemSummary`, `StockItemStock`,
`StockItemMovementTable`, `StockEntryDialog`, `StockSettingsDialog`, `ItemLabelDialog`,
`ShelfLabelDialog`. `StockItemTextsProvider` replaces any word of `STOCK_ITEM_TEXTS`. The screens
ask for a label's size and pass it on as `size`; they need no stylesheet beyond ui's and app-kit's,
and stand inside app-kit's `AppKitProvider`.

### Testing (`@handijitcom/domain-stock/testing`)

`ledgerInvariants(db, verify, { forbid, costedKinds? })` answers every broken promise: movements
equal balances key by key (the ledger less the balance is 0), reserved equals the open
reservations, summaries, totals and days, no key or warehouse below zero under `forbid`, never a
lot or serial below zero, a transfer line never takes more out of transit than it put in, serial
numbers in one place, the average cost replayed equals what was written, SQLite's quick check.
`costedKinds` names the program's costed movement kinds. `seededRandom(seed)` for randomized
worlds.

## Events

Told inside the write's transaction; `…removing` events carry `refuse`.

| Event                                                 | When                                                                  |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| `stock.movement.posted`                               | After `post` or `reverse`: the source, the movements, the variants    |
| `stock.reservation.changed`                           | After `reserve` or `release`                                          |
| `stock.warehouse.removing`, `stock.location.removing` | Before a removal: the engine refuses one its documents or counts name |
| `stock.lot.status_changed`                            | Lots quarantined, released, blocked                                   |
| `stock.serial.state_recorded`                         | A state recorded beside the ledger                                    |

`onProductEvent` answers the card's events: a product that moved keeps its base unit and
tracking; a serial format with a rule (the IMEI, a program's) is refused while a serial number in
stock does not fit it; a product or a variant is not removed while a movement of it stands (one
whose every movement was reversed may go, its rows stay in the ledger), a product unit once a
movement was entered in it.

## Semantics

- **The ledger.** `post` writes each movement through the record store and, in the same
  transaction, its balance, its warehouse's summary, the variant's average and values, its day and
  its serial number's place. A movement names a location of its own warehouse, a lot of its own
  product and a serial number of its own variant; a serial-tracked item's movement carries its
  serial number ("Seri izlenen üründe seri numarası zorunludur.") and a lot-tracked item's its lot
  ("Lot izlenen üründe lot numarası zorunludur."), `INVALID` on that field otherwise. A reversal
  copies the movement it undoes. Then the batch is checked: a serial number below zero somewhere
  or in stock twice is `INVALID`.
- **Negative stock.** A key or a warehouse total the batch takes below zero is refused with the
  data contract's `BLOCKED` and `details.reason` `"negative_stock"`, with `details.shortages` and
  `details.confirmable`; nothing is written then. An ordinary item follows the policy: `forbid`
  (the package's default) refuses, `warn` refuses until the user confirms (`confirmable: true`,
  then `allowNegative`), `allow` writes. The engine installs `warn`, so a part issue goes below
  zero with a warning. A lot- or serial-tracked item never goes below zero, whatever the policy
  (`confirmable: false`). A reversal's shortages and a serial number it would put in two places
  (`details.serialConflicts`), and a location move short of stock, are `BLOCKED` the same way.
- **Sold twice.** A serial number that already went out by an issue (a ring scanned on two
  receipts) is refused on the second: `INVALID` on `serialId` with `details` `{ reason:
"already_sold", serialId, serialNo, source }`, `source` being the first receipt. Nothing of the
  second batch is written; a returned piece, or one whose issue is reversed, sells again. A piece in
  another warehouse is refused without the reason.
- **Goods received.** `goods` says every wrong line at once, `INVALID` on `lines.<n>.quantity` (zero, below zero or,
  with `wholeUnits`, a fraction), `lines.<n>.serials`,
  `lines.<n>.lot` or `lines.<n>.expiresOn`: a serial number per unit, none twice and none in stock;
  a lot for a lot-tracked card, its expiry date when the card expires, never another date than the
  lot has. Each serial number is a movement of its own; every movement is a `receipt` under the
  source with the line's `sourceLineId`, on the line's shelf or the card's own.
- **Stock by hand** costs the card's purchase price without its VAT; a card without a price in lira
  comes in at the average, which stays as it is. A serial- or lot-tracked card comes in by a goods
  receipt only.
- **The average cost.** A costed inflow (`opening`, `receipt`, a program's costed kind) averages
  its cost in over what is held outside the scrap warehouse:
  `(held × average + quantity × cost) / (held + quantity)`, exact, half away from zero; with
  nothing held it is the cost. Every movement carries `avg_cost_after`; an issue leaves at the
  average. A reversal of a costed inflow outside the scrap warehouse takes its own cost back out
  (`averageOut`); when the pool cannot give the value back, the average goes back to the one
  before that movement.
- **Reversal.** `reverse(source)` writes the opposite of every standing movement of the source,
  newest first, with the note `İptal`, after refusing a serial number the undo would put in two
  places (`reversalConflicts`) and the shortages under the policy (`reversalShortages`). A source
  reversed once has nothing left to reverse. With `onlyLatest` (a stock count or correction) it is
  refused, `BLOCKED` with `details.reason` `"superseded"`, while the same card has a newer standing
  movement of the same source type in the warehouse; `isSuperseded(source)` tells beforehand.
- **Serial numbers.** In stock or in custody where their movements net one unit (outside scrap);
  else scrapped (their last standing inflow went into scrap), sold, returned, or lost. A state
  recorded with `recordState` holds until the serial moves again.
- **Sellable.** A sale, transfer or custody slip that names no location never takes from a return,
  quarantine or receiving location (`sellableOnly`, `sellable`, `SELLABLE_LOCATION_SQL`).
- **Allocation.** The named location only, else the default location first, then the others by
  code; a lot product by its rule (FEFO, FIFO; `free` takes FEFO's order), never a blocked lot, an
  expired use-by lot or one that expires before the customer's minimum; a supplier return takes
  quarantine and return locations first and any lot but a destroyed one.
- **Reservations** are rows per source; the balances' reserved figure follows them.
  `available` is on hand less reserved. Whether a reservation may be made (the work order's "all
  or nothing") is the caller's rule.
- **Critical level.** An item policy's `minQty` per warehouse; the status list's `critical` filter
  shows an item below it, also in a warehouse it never moved in.
- **Values.** `stock_summary.value = round(quantity × average / 10⁶)` per (variant, warehouse);
  totals are sums of rows.
- **Cards that keep no stock.** A service, and goods the card does not count (`trackStock`
  false), take no movement (`INVALID`). A reversal still undoes what a card wrote before it
  stopped counting.
- **Business day.** A movement's `date` is the company's day of its moment (`Europe/Istanbul`
  unless the company record or `timeZone` says otherwise), read by `@handijitcom/date`.
- **Locations** form a tree inside their warehouse: a location never goes under one of its own
  descendants, and one with sub-locations, movements or a serial number on it is not removed.

## Known limits

- The stock list grouped by location or lot sums the balances per key; at the specification's
  volume it may come near the 300 ms budget, which the program's perf gate measures.
- A serial number's recorded state wins when it is later than its last movement; two nodes
  recording states for one serial merge as ledger rows. Revisit with sync.

## Migrating from @handijit/domain-stock

1.0.0 is 0.2.0 under the `@handijitcom` scope with the changes made before the first
release. An archive build and this one were run side by side on 42,021 random calls of the pure
functions and 300 random scenario scripts on SQLite (about 80,000 service calls, names mapped);
every difference is one of these:

| Before (0.2.0)                                                                                                                         | Now (1.0.0)                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `@handijit/data` ^0.9, `decimal` ^0.1.1, `domain-product` ^0.2.0, `tr` ^1.3                                                            | `@handijitcom/data` ^2.0.0, `date` ^1.0.0, `decimal` ^1.0.0, `domain-product` ^1.0.0, `tr` ^1.1.0 |
| `StokError`, `isStokError`, `reviveStokError`, `StokErrorCode`                                                                         | `StockError`, `isStockError`, `reviveStockError`, `StockErrorCode`                                |
| `STOK_TEXTS`, `mergeStokTexts`, `StokTexts`, `StokTextOverrides`                                                                       | `STOCK_TEXTS`, `mergeStockTexts`, `StockTexts`, `StockTextOverrides`                              |
| `StokEvent`, `StokEventType`                                                                                                           | `StockEvent`, `StockEventType`                                                                    |
| `createStokHizmeti(context, urun, options)`, `StokHizmeti`, `StokHizmetiOptions`                                                       | `createStockService(context, options)`, `StockService`, `StockServiceOptions`                     |
| `onUrunEvent` (`UrunEvent`)                                                                                                            | `onProductEvent` (`ProductEvent`)                                                                 |
| `STOK_TABLES`, `STOK_SCHEMA_V1_SQL`, `STOK_SCHEMA_STEPS`, `STOK_SCHEMA_VERSION` (2)                                                    | `STOCK_TABLES`, `STOCK_SCHEMA_SQL`, `STOCK_SCHEMA_STEPS`, `STOCK_SCHEMA_VERSION` (1)              |
| `migrateStokSchema`, `stokSchemaVersion`                                                                                               | `migrateStockSchema`, `stockSchemaVersion`                                                        |
| `cari.contact`, `CONTACT_TYPE`, `ContactId`                                                                                            | `party.account`, `ACCOUNT_TYPE`, `AccountId`                                                      |
| `stock_warehouse.sort_key` (`turkishSortKey`), the list sorted in JavaScript                                                           | `name_sort` (`@handijitcom/tr`'s `sortKeyTr`), the list ordered in SQL                            |
| `copyLegacyLedger`, `planLegacyLedgerIds`, `LegacyLedgerOptions`, `LegacyLedgerReport`, `LegacySource`                                 | Removed (no 1.x user)                                                                             |
| `COSTED_INBOUND_KINDS` lists `count_surplus_costed`                                                                                    | `opening`, `receipt`                                                                              |
| `fillText("{constructor}")` writes `Object`'s source                                                                                   | Only the values' own fields fill a mark                                                           |
| A location may go under its own descendant                                                                                             | `INVALID` on `parentId`                                                                           |
| `post` writes a location of another warehouse, a lot of another product, a serial number of another variant                            | `INVALID` on `locationId`, `lotId` or `serialId`                                                  |
| `post` stores a malformed `occurredAt` or `date`, a fractional `enteredQuantity`; a fractional `unitCost` throws BigInt's `RangeError` | A `TypeError`                                                                                     |
| `NEGATIVE_STOCK` refusal                                                                                                               | `BLOCKED` with `details.reason` `"negative_stock"` (data contract §10)                            |
| A serial- or lot-tracked movement without its serial number or lot is written                                                          | `INVALID` on `serialId` or `lotId`                                                                |
| `allocate` answers a negative quantity as a negative `missing`                                                                         | A `TypeError`                                                                                     |

The product card's own 1.0.0 changes show through the ledger too: a service saved back as goods
keeps stock now, so the ledger takes its movements.

## Bundle size

| File                | Raw       | Gzip     | Brotli   | Gzip budget |
| ------------------- | --------- | -------- | -------- | ----------- |
| `build/index.mjs`   | 21.06 kB  | 7.41 kB  | 6.49 kB  | 7.80 kB     |
| `build/sqlite.mjs`  | 186.76 kB | 42.42 kB | 34.68 kB | 44.50 kB    |
| `build/react.mjs`   | 34.72 kB  | 8.45 kB  | 7.49 kB  | 9.30 kB     |
| `build/testing.mjs` | 11.44 kB  | 3.36 kB  | 2.91 kB  | 3.50 kB     |

| Entry       | ESM                 | CommonJS            | Types                                       |
| ----------- | ------------------- | ------------------- | ------------------------------------------- |
| `.`         | `build/index.mjs`   | `build/index.cjs`   | `build/index.d.mts`, `build/index.d.ts`     |
| `./sqlite`  | `build/sqlite.mjs`  | `build/sqlite.cjs`  | `build/sqlite.d.mts`, `build/sqlite.d.ts`   |
| `./react`   | `build/react.mjs`   | `build/react.cjs`   | `build/react.d.mts`, `build/react.d.ts`     |
| `./testing` | `build/testing.mjs` | `build/testing.cjs` | `build/testing.d.mts`, `build/testing.d.ts` |

## TypeScript

Ids are `@handijitcom/data`'s branded `Id<"stock.movement">` and kin; the card's
(`VariantId`, `ProductId`, `AccountId`) are `@handijitcom/domain-product`'s. Scaled values are
`@handijitcom/decimal`'s `Qty4`, `Price4`, `Kurus`. A program's movement kind is a `MovementKind`
beside the shipped `BuiltinMovementKind`s. The other entries import the pure one by its published
name, so a program holds one `StockError` class whichever entry threw.

## Merged cards

When two cards become one, `moveSubject(type, fromId, toId, reason?)` moves the suppliers of reorder
rules and the sources of movements. Call it from domain-party's hooks, inside the merge's
transaction; a merge refused later takes everything back.

```ts
const party = createPartyStore(data, {
  onContactMerge: (from, to) => {
    stock.moveSubject("party.contact", from, to);
  },
  onAccountMerge: (from, to) => {
    stock.moveSubject("party.account", from, to);
  },
});
```

It answers `{ moved, merged }`; each moved row is journaled and keeps its version.

## Contributing

```sh
npm install
npm run verify
```

`verify` runs lint (with Prettier), the architecture rules, type checks, the tests with 100 %
coverage, the build, the build checks (each entry imports only what its process can load, ES
modules and CommonJS export the same names), the size budget, publint, attw and the tarball smoke
test.

## Releasing

Add the version's section to `CHANGELOG.md`, raise the version in `package.json`, push to
`master`: the publish workflow verifies, publishes with provenance, tags `v<version>` and creates
the GitHub Release. A version already on npm is skipped.

## License

MIT © Han Dijit
