#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers, and loads every entry by
# its published name as an ES module and as CommonJS, then runs real work through each: the IMEI
# check, a migrated file with a receipt, a sale and its reversal, the ledger checked against its
# balances, a goods receipt and a card's stock page and label, and the test helpers. Run it after `npm run build`. Network access is needed for the
# peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npx --prefix "$ROOT" handijit-smoke-install "$ROOT" --tarball "$TARBALL" @handijitcom/app-kit \
  @handijitcom/barcode @handijitcom/data @handijitcom/date @handijitcom/decimal \
  @handijitcom/domain-product @handijitcom/tr @handijitcom/ui react react-dom

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { createProductService, migrateProductSchema } from "@handijitcom/domain-product/sqlite";
import { productInput } from "@handijitcom/domain-product/testing";
import { isStockError, isValidImei } from "@handijitcom/domain-stock";
import { StockItemPage } from "@handijitcom/domain-stock/react";
import { createStockService, migrateStockSchema, stockItem } from "@handijitcom/domain-stock/sqlite";
import { ledgerInvariants } from "@handijitcom/domain-stock/testing";

if (!isValidImei("490154203237518") || isValidImei("490154203237519"))
  throw new Error("ESM: the pure entry is broken");

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migrateProductSchema(db);
migrateStockSchema(db);
const context = createDataContext(db);
let stock;
const card = createProductService(context, { companyRate: () => null, onEvent: (event) => stock.onProductEvent(event) });
stock = createStockService(context);
const productId = card.products.save(productInput("K1"));
const variantId = card.products.get(productId).variants[0].id;
const warehouseId = stock.warehouses.save({ id: null, code: "MRK", name: "Merkez" });
const sale = { type: "sales.document", id: "0193a3c4-7e21-7a3b-9c4d-000000000001" };
stock.post(null, [{ variantId, warehouseId, direction: 1, quantity: 50_000, unitCost: 100_000, kind: "receipt" }]);
stock.post(sale, [{ variantId, warehouseId, direction: -1, quantity: 20_000, kind: "issue" }]);
let refused;
try {
  stock.post(sale, [{ variantId, warehouseId, direction: -1, quantity: 40_000, kind: "issue" }]);
} catch (error) {
  refused = error;
}
stock.reverse(sale);
if (
  stock.available(variantId, warehouseId) !== 50_000 ||
  stock.averageCost(variantId) !== 100_000 ||
  !isStockError(refused) ||
  refused.code !== "BLOCKED" ||
  ledgerInvariants(db, () => stock.verify(false), { forbid: true }).length !== 0
)
  throw new Error("ESM: the sqlite and testing entries are broken");
stock.goods.receive({
  source: { type: "commercialdocument.document", id: "0193a3c4-7e21-7a3b-9c4d-000000000002" },
  lines: [{ variantId, warehouseId, quantity: 10_000, unitCost: 100_000 }],
});
const items = stockItem(context, card, stock, { warehouse: () => warehouseId });
items.settings({ product: productId, shelf: "A-01" });
if (
  items.view({ product: productId }).stock.onHand !== 60_000 ||
  !items.shelfLabel({ product: productId }).html.includes("A-01") ||
  typeof StockItemPage !== "function"
)
  throw new Error("ESM: the goods receipt, the stock item or the react entry is broken");
db.close();
console.log("@handijitcom/domain-stock and its /sqlite, /react, /testing entries: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");
const { createDataContext, migrateDataTables } = require("@handijitcom/data/sqlite");
const { migrateProductSchema } = require("@handijitcom/domain-product/sqlite");
const { averageIn, StockError } = require("@handijitcom/domain-stock");
const { createStockService, migrateStockSchema, STOCK_SCHEMA_VERSION, virtualWarehouseId } = require("@handijitcom/domain-stock/sqlite");
const { STOCK_ITEM_TEXTS } = require("@handijitcom/domain-stock/react");
const { seededRandom } = require("@handijitcom/domain-stock/testing");

if (averageIn(100_000, 100_000, 100_000, 200_000) !== 150_000 || new StockError("x", "INVALID").name !== "StockError")
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migrateProductSchema(db);
if (migrateStockSchema(db).to !== STOCK_SCHEMA_VERSION) throw new Error("CJS: the sqlite entry is broken");
const stock = createStockService(createDataContext(db));
if (
  stock.warehouses.list({ includeVirtual: true }).length !== 4 ||
  stock.warehouses.virtual("transit") !== virtualWarehouseId("transit") ||
  STOCK_ITEM_TEXTS.head.enter !== "Stok girişi" ||
  seededRandom(7)() !== seededRandom(7)()
)
  throw new Error("CJS: the sqlite, react and testing entries are broken");
console.log("@handijitcom/domain-stock and its /sqlite, /react, /testing entries: CJS OK");
JS

node esm.mjs
node cjs.cjs
