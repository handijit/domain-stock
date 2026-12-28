# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.9.0] - 2026-12-28

### Added

- `reverse(source, { onlyLatest: true })` refuses (`superseded`) to take a count or a correction back while the same
  card has a newer one in the warehouse; `isSuperseded(source)` tells beforehand. Taking an old correction back under
  a later one left a stock nobody counted.
- `createStockService`'s `wholeUnits`: a card counted in whole units refuses a fraction (`wholeQuantity`). Off by
  default.

### Changed

- `goods.check` and `goods.receive` say a zero or negative quantity on its own line (`lines.<n>.quantity`) in the
  user's words; it was a `TypeError`.

## [2.8.1] - 2026-12-25

### Fixed

- What is reserved of a product and how many products a shelf holds are read by their indexes; each
  reservation read every reservation ever made, each shelf every balance.

## [2.8.0] - 2026-12-24

### Added

- `StockItemPage onReceive`: the next step of a serial or lot tracked card is "Mal kabul yaz" and opens
  the program's goods receipt, in place of a "Stok girişi" that can never be pressed.

### Changed

- Requires @handijitcom/domain-product ^4.0.0, where a card may be without a VAT rate. A unit entered
  by hand costs the purchase price without the VAT its purchase takes, and the stock card shows the
  rate a sale takes, each from the card, its group or the company.
- The tables' number and money columns say why they are not edited (`readOnly`, ui 4.24 `DataTable`), so an engine's
  screens pass `undeclaredCells`. Requires `@handijitcom/ui` 4.24.

## [2.7.0] - 2026-12-22

### Added

- `StockItemView.priceIncludesVat`: whether the card's two prices are with their VAT.

### Changed

- `StockItemSummary` says it: "Alış fiyatı (KDV dahil)" or "(KDV hariç)", the sale price alike, and
  "Ortalama maliyet (KDV hariç)". A price with VAT stood beside a cost without it unexplained.

## [2.6.4] - 2026-12-22

### Fixed

- `StockItemSummary` writes the average cost in whole kuruş ("363,64 TL", not "363,6364 TL").

## [2.6.3] - 2026-12-22

### Fixed

- `StockSettingsDialog`: a supplier search repeated with the same text is read again; the list used
  to stay at "yükleniyor".

## [2.6.2] - 2026-12-22

### Changed

- `@handijitcom/app-kit` 8 is accepted beside 7: nothing this package uses changed in it.

## [2.6.1] - 2026-12-22

### Fixed

- No button of the package sends the form it stands in by itself: each says its type, and lint
  (`handijit/button-has-type`, `@handijitcom/config` 1.6) refuses one that does not.

## [2.6.0] - 2026-12-22

### Added

- `stockItem().movements({ product, serial })`: one piece's movements only, for the page of a
  piece kept by its serial number.

## [2.5.0] - 2026-12-22

### Added

- `moveSubject(type, fromId, toId, reason?)`: when two cards become one, moves the suppliers of
  reorder rules and the sources of movements inside the merge's transaction (`SubjectMover`,
  `SubjectMove`).

## [2.4.0] - 2026-12-22

### Added

- A serial number issued a second time is told as sold: `INVALID` on `serialId`, as before, now with
  `details.reason` `"already_sold"`, the serial number and the source of its first issue, in its own
  sentence (`serials.alreadySold`) instead of "not in this warehouse".

## [2.3.0] - 2026-12-22

### Added

- `labels.narrow`: a code whose bars a scanner could not read on the chosen size is refused in words
  (reason `labelTooNarrow`, field `size`), so the label dialogs say it under the size.

### Changed

- Peer `@handijitcom/barcode` ^2.4.0: it refuses such a code instead of printing it, and prints a long
  shelf code under its text, as wide as the label.

## [2.2.0] - 2026-12-22

### Added

- `stockItem`'s `itemLabel({ size })` (40×30, 50×30 by default, 60×40, 100×50 mm) and
  `shelfLabel({ size })` (40×30, 60×40, 100×50 by default); a size that is not made is refused
  (`labels.size`, field `size`). `ITEM_LABEL_SIZES`, `SHELF_LABEL_SIZES`, their defaults and the
  types `ItemLabelSize`, `ShelfLabelSize`.
- The label dialogs ask for the size. `StockItemApi`'s `itemLabel` and `shelfLabel` get it as
  `size`: the program's channel passes it on to `stockItem`.

### Changed

- The label document's `<title>` is the label's title in the program's word ("Ürün etiketi").
- Peer `@handijitcom/barcode` ^2.2.0 (the sizes); 2.3 also prints a long code whole.

## [2.1.0] - 2026-12-22

### Added

- `goods` on the service: `check(lines)` and `receive({ source, date?, lines })`, the stock half of
  a goods receipt. Serial numbers, lots and expiry dates are checked together, each refusal under
  its line's field; a lot given another expiry date than it has is refused instead of the new date
  being lost.
- `stockItem` from `/sqlite`: a card's stock page (`view`, `movements`, `settings`, `enter`), its
  50×30 and shelf 100×50 labels (`itemLabel`, `shelfLabel`), and a list's `onHand` and
  `belowCritical`. Documents, orders, suppliers and what follows an entry come in as functions; the
  card's word as a `StockTerm`.
- The `/react` entry: `StockItemPage` and its parts and dialogs, `STOCK_ITEM_TEXTS`,
  `StockItemTextsProvider`, `useStockItemTexts`.
- `STOCK_TERMS`, `termValues`, `shelfWords`; the text groups `goods`, `items` and `labels`; the
  refusal code `WRONG_STATUS`.

### Changed

- New peer `@handijitcom/barcode` ^2.1.0 (`/sqlite` lays the labels out with it); optional peers of
  `/react`: `@handijitcom/app-kit` ^7.1.0, `@handijitcom/ui` ^4.14.0, `react` ^19.

### Fixed

- A card or a variant whose every movement was reversed can be removed, so an import of cards with
  opening stock is taken back whole. One with a movement that stands is still refused.

## [2.0.1] - 2026-12-19

### Fixed

- The `@handijitcom/domain-product` peer range accepts 3.x. Its 3.0.0 only removed
  `products.countActive()`, which this package does not use; a program on domain-product 3 (D43)
  no longer meets a peer conflict on install.

## [2.0.0] - 2026-12-19

### Removed

- **Breaking:** `warehouses.countActive()`. It counted the active warehouses for a trial
  limit; the license-key model (D43) has no trial and no limits.

## [1.1.1] - 2026-12-13

### Fixed

- A labour card (`@handijitcom/domain-product` 2.2 `labor` kind) keeps no stock like a service card: it is left
  out of the stock lists and slow movers, and a move or posting for it is refused with "İşçilik kartının stoğu olmaz.".

## [1.1.0] - 2026-12-13

### Added

- `STOCK_MODULE` from `/sqlite`: the module (`stock`) for `@handijitcom/engine-kit`'s migration
  chain, so an engine declares it without an adapter, after `product`.

## [1.0.1] - 2026-12-12

### Changed

- The peer `@handijitcom/domain-product` accepts 2.x as well (`^1.0.0 || ^2.0.0`); 2.0 renamed only its custom field columns, which this package does not use. Tests run against 2.0.0.

## [1.0.0] - 2026-12-12

First release under the `@handijitcom` scope: previously `@handijit/domain-stock` 0.2.0,
unpublished and used by no program, so the owner's decisions of 12 December 2026 are taken here
instead of in a later major: English names and the data contract's polymorphic type, the
contract's sort column, one schema step, and no move of Stok Takip 1.x's ledger. The three entries
are the same (`@handijitcom/domain-stock`, `/sqlite`, `/testing`). An archive build (with its old
peers) and this one were run side by side on 42,021 random calls of the pure functions and 300
random scenario scripts of 200 steps on SQLite (about 80,000 service calls, names mapped): the
only differences are the product card's own 1.0.0 change (a service saved back as goods keeps
stock). A second run of 300 scripts that also writes the inputs fixed below differs only where
listed, and a third run that writes serial- and lot-tracked movements without their serial
number or lot differs only by that refusal. In every script of the three runs the ledger less
the balances is 0, key by key.
[The README's migration table](./README.md#migrating-from-handijitdomain-stock) lists each
change.

### Changed

- **Renamed** to `@handijitcom/domain-stock`; the entries import each other by the new name.
- **English names** (data contract §2): `StokError` → `StockError` (its `name` too),
  `StokErrorCode` → `StockErrorCode`, `isStokError` → `isStockError`, `reviveStokError` →
  `reviveStockError`, `STOK_TEXTS` → `STOCK_TEXTS`, `StokTexts` → `StockTexts`,
  `StokTextOverrides` → `StockTextOverrides`, `mergeStokTexts` → `mergeStockTexts`, `StokEvent` →
  `StockEvent`, `StokEventType` → `StockEventType`, `createStokHizmeti` → `createStockService`,
  `StokHizmeti` → `StockService`, `StokHizmetiOptions` → `StockServiceOptions`, `onUrunEvent` →
  `onProductEvent`, `STOK_TABLES` → `STOCK_TABLES`, `STOK_SCHEMA_V1_SQL` → `STOCK_SCHEMA_SQL`,
  `STOK_SCHEMA_STEPS` → `STOCK_SCHEMA_STEPS`, `STOK_SCHEMA_VERSION` → `STOCK_SCHEMA_VERSION`,
  `migrateStokSchema` → `migrateStockSchema`, `stokSchemaVersion` → `stockSchemaVersion`. The
  sentences a user reads stay Turkish.
- **`createStockService(context, options)`**: the card's service is no argument any more (0.2.0
  took it and never used it); the ledger reads the card's tables and the program points the card's
  `onEvent` at `onProductEvent`.
- **A write below zero is `BLOCKED`** (data contract §10; was the package's own
  `NEGATIVE_STOCK`), with `details.reason` `"negative_stock"` beside the shortages, the
  confirmation flag and a reversal's serial conflicts; `StockErrorCode` is `INVALID`,
  `NOT_FOUND`, `CONFLICT` or `BLOCKED` (owner's decision, 12 December 2026). The rule itself
  stays: an ordinary item follows the policy (the engine installs `warn`, K-6), a lot- or
  serial-tracked item never goes below zero.
- **A serial-tracked movement needs its serial number, a lot-tracked one its lot** (owner's
  decision, 12 December 2026): `post` refuses one without (`INVALID` on `serialId` or `lotId`);
  a reversal copies its movement as before.
- **The polymorphic type of a supplier is `party.account`** (was `cari.contact`): `CONTACT_TYPE`
  → `ACCOUNT_TYPE`, the CHECK of `stock_item_policy.supplier_type`, and `ItemPolicy.supplierId`
  and `ItemPolicyInput.supplierId` are `@handijitcom/domain-product`'s `AccountId`.
- **The warehouse's sort column is `name_sort`** (data contract §6; was `sort_key`), filled with
  `@handijitcom/tr`'s `sortKeyTr`; the warehouse list is ordered in SQL by `(sort, name_sort, id)`
  instead of a JavaScript sort. The card's columns the stock list reads are domain-product 1.0's
  (`product_product.name_sort` and its index).
- **One schema step** (`STOCK_SCHEMA_VERSION` 1, was 2): the tables and the shipped rows in one
  step; no file was made before.
- **The business day** is read by `@handijitcom/date`'s `instantToZonedTime` (was
  `@handijit/tr`'s `formatDate`), and `addDays` and `daysBetween` come from `@handijitcom/date`:
  the same days.
- **Peers**: `@handijitcom/data` ^2.0.0, `@handijitcom/date` ^1.0.0 (new), `@handijitcom/decimal`
  ^1.0.0, `@handijitcom/domain-product` ^1.0.0 and `@handijitcom/tr` ^1.1.0.
- **No field encryption** (data 2.0, owner's decision D32): the module never declared a sensitive
  column; its table definitions no longer carry data's `sensitiveColumns` field.
- The shipped rows' ids come from `@handijitcom/data`'s `fixedId` directly (the same ids).
- The timing budgets of the volume test allow ten times the specification's figures, so a busy
  test machine never fails the suite; the program's perf gate measures the budgets.
- The tooling comes from `@handijitcom/config`; `verify` adds a build check and the tarball smoke
  test installs the peers from npm.
- **Size budgets** (gzip): `build/index.mjs` 7 kB (6.62 kB), `build/sqlite.mjs` 38.5 kB (37.33 kB,
  was 45 kB with the 1.x move), `build/testing.mjs` 3.5 kB (3.36 kB).

### Added

- `STOCK_TEXTS.locations.parentCycle`, the sentence of a location put under its own descendant,
  and `STOCK_TEXTS.ledger.serialRequired` and `lotRequired`.

### Fixed

- `COSTED_INBOUND_KINDS` listed `count_surplus_costed`, a kind the ledger never takes (`post`
  refuses it as unknown), and `ledgerInvariants` costed a program's kind of that name: with an
  uncosted `count_surplus_costed` kind it reported a sound ledger's average as broken. The list is
  `opening` and `receipt`, the costed kinds of `MOVEMENT_KIND_RULES`.
- A location could be put under one of its own descendants; then neither could be removed (each
  had a sub-location). `locations.save` refuses it (`INVALID` on `parentId`, "Bir raf kendi alt
  rafının altına taşınamaz.").
- `post` wrote stock on a location of another warehouse, a lot of another product or a serial
  number of another variant (and threw SQLite's raw foreign key error for one that did not
  exist). It refuses each (`INVALID` on `locationId`, `lotId` or `serialId`); a reversal copies
  its movement as before.
- `post` stored a malformed `occurredAt` or `date` and a fractional `enteredQuantity`, and a
  fractional `unitCost` failed with BigInt's `RangeError`: each is a `TypeError` now.
- `allocate` answered a negative quantity with a negative `missing`; it is a `TypeError` now (0
  still answers what is on hand).
- `fillText` filled a mark named after an `Object` member (`{constructor}`) with that member's
  source; only the values' own fields fill a mark now.

### Removed

- **The move of Stok Takip 1.x's ledger** (owner's decision: no 1.x user): `copyLegacyLedger`,
  `planLegacyLedgerIds`, their types (`LegacyLedgerOptions`, `LegacyLedgerReport`,
  `LegacySource`) and their `stock.legacy_*` journal events.
- The `contract` step (`@handijit/program-tools`) and its sample database (D10); the data
  contract's checks are the package's own unit tests.
- Tests of a design 0.2.0 never had (movement kinds with a `both` direction, `serials.formatRule`)
  and of the 1.x move; stale expectations of the other ported tests now follow the code.
- Code no input could reach: an unknown serial number's place (`null`), which no caller asks for.

## [0.2.0] - 2026-11-14

The ledger's English prefix on `@handijit/domain-product` 0.2, the two lists a sector package
extends (`movementKinds`, `serialFormats`), `serials.findInStock`, and the cards that keep no
stock. Unpublished.

## [0.1.1] - 2026-11-12

Fixes of the 1.x ledger move. Unpublished.

## [0.1.0] - 2026-11-12

The stock ledger, extracted from Stok Takip Programı 1.0's engine. Unpublished.

[1.1.0]: https://github.com/handijit/domain-stock/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/handijit/domain-stock/releases/tag/v1.0.1
[1.0.0]: https://github.com/handijit/domain-stock/releases/tag/v1.0.0
[0.2.0]: https://github.com/handijit/domain-stock/releases/tag/v0.2.0
[0.1.1]: https://github.com/handijit/domain-stock/releases/tag/v0.1.1
[0.1.0]: https://github.com/handijit/domain-stock/releases/tag/v0.1.0
