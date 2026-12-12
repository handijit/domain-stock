import { fixedId } from "@handijitcom/data/sqlite";

import { SEED_REASONS, VIRTUAL_WAREHOUSES } from "@handijitcom/domain-stock";
import type {
  ReasonId,
  ReasonScope,
  VirtualKind,
  WarehouseId,
} from "@handijitcom/domain-stock";

// The ids of the rows the module ships (stock extraction SÇ8): the same in every file, made by
// any installation. `@handijitcom/data`'s `fixedId`, `uuidV7From(0, SHA-256("<entity>|<natural
// key>"))`: the time field is 0, so a shipped row sorts before every row a user made.

/** The fixed id of a virtual warehouse, by its kind (`transit`). */
const virtualWarehouseId = (kind: VirtualKind): WarehouseId =>
  fixedId("stock.warehouse", kind);

/** The fixed id of a shipped reason, by the scope and name it was shipped with. */
const seedReasonId = (scope: ReasonScope, name: string): ReasonId =>
  fixedId("stock.reason", `${scope}|${name}`);

/** The ids of every shipped row, in shipping order. */
const SEED_IDS: Readonly<{ warehouses: WarehouseId[]; reasons: ReasonId[] }> =
  Object.freeze({
    warehouses: VIRTUAL_WAREHOUSES.map((row) => virtualWarehouseId(row.kind)),
    reasons: SEED_REASONS.map(([scope, name]) => seedReasonId(scope, name)),
  });

export { SEED_IDS, seedReasonId, virtualWarehouseId };
