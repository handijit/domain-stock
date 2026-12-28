import type { DataContext } from "@handijitcom/data/sqlite";
import type { ProductEvent, VariantId } from "@handijitcom/domain-product";

import type {
  AllocateInput,
  Allocation,
  MovementKindRule,
  VerifyResult,
} from "@handijitcom/domain-stock";

import { createAllocate } from "./allocate";
import { createCatalog } from "./catalog";
import type { Catalog } from "./catalog";
import { makeInternals } from "./context";
import type { StockServiceOptions } from "./context";
import { createCount } from "./count";
import type { Count } from "./count";
import { createDerived } from "./derived";
import { createGoods } from "./goods";
import type { Goods } from "./goods";
import { createLedger } from "./ledger";
import type { Ledger } from "./ledger";
import { createLots } from "./lots";
import type { Lots } from "./lots";
import { createLocationMove } from "./moves";
import type { LocationMoveResult } from "./moves";
import { createQueries } from "./queries";
import type { Queries } from "./queries";
import { createProductHooks } from "./product-hooks";
import { createSubjectMover } from "./subject-move";
import type { SubjectMover } from "./subject-move";

/** The stock ledger's service face (`createStockService`, stock extraction §5.2). */
type StockService = {
  readonly warehouses: Catalog["warehouses"];
  readonly locations: Catalog["locations"] & {
    /** Moves stock from one location to another inside a warehouse (a pair of movements). */
    readonly move: (
      input: Parameters<ReturnType<typeof createLocationMove>>[0]
    ) => LocationMoveResult;
  };
  readonly policies: Catalog["policies"];
  readonly reasons: Catalog["reasons"];
  readonly lots: Lots["lots"];
  readonly serials: Lots["serials"] & {
    /** Serial numbers a source's reversal would put in two places or take from where they are not. */
    readonly reversalConflicts: Ledger["reversalSerialConflicts"];
  };
  readonly post: Ledger["post"];
  readonly reverse: Ledger["reverse"];
  readonly isSuperseded: Ledger["isSuperseded"];
  readonly reversalShortages: Ledger["reversalShortages"];
  readonly reserve: Ledger["reserve"];
  readonly release: Ledger["release"];
  readonly reservation: Ledger["reservation"];
  readonly reservations: Ledger["reservations"];
  readonly available: Ledger["available"];
  readonly sellable: Ledger["sellable"];
  readonly unsellableLocation: Ledger["unsellableLocation"];
  readonly onHand: Ledger["onHand"];
  readonly averageCost: Ledger["averageCost"];
  readonly movement: Ledger["movement"];
  readonly movementsOf: Ledger["movementsOf"];
  /**
   * The rule of a movement kind the service takes (a shipped one or the program's
   * `movementKinds`), or null for one it does not take.
   */
  readonly movementKind: (kind: string) => MovementKindRule | null;
  readonly allocate: (input: AllocateInput) => Allocation;
  readonly count: Count;
  /** Goods received under a document: serial numbers, lots and expiry dates checked, then posted. */
  readonly goods: Goods;
  readonly queries: Queries;
  /** Compares every derived table with the ledger; with `repair`, rebuilds what differs. */
  readonly verify: (repair: boolean) => VerifyResult;
  /** Builds the derived tables again from the ledger (data contract §11.6 `stock.rebuild`). */
  readonly rebuild: (variantIds?: readonly VariantId[] | null) => void;
  /**
   * The ledger's answer to the product card's events: pass it to `createProductService`'s
   * `onEvent`.
   */
  readonly onProductEvent: (event: ProductEvent) => void;
};

/**
 * The stock ledger's service face (data contract §2, stock extraction §5.2) over one file's
 * data context, `migrateProductSchema` and `migrateStockSchema` having run. The ledger reads the
 * product card's tables (the dependency's direction) and answers the card's events through
 * `onProductEvent`. Every write goes through `@handijitcom/data`'s record store (common columns,
 * the optimistic lock, soft delete, the journal, the write hook) in the context's transaction and
 * tells `onEvent` inside it; a refusal is a `StockError`.
 */
const createStockService = (
  context: DataContext,
  options: StockServiceOptions = {}
): StockService & SubjectMover => {
  const x = makeInternals(context, options);
  const derived = createDerived(x);
  const ledger = createLedger(x, derived);
  const catalog = createCatalog(x);
  const lots = createLots(x, derived);
  const move = createLocationMove(x, ledger);
  return Object.freeze({
    ...createSubjectMover(context),
    warehouses: Object.freeze({ ...catalog.warehouses }),
    locations: Object.freeze({ ...catalog.locations, move }),
    policies: Object.freeze({ ...catalog.policies }),
    reasons: Object.freeze({ ...catalog.reasons }),
    lots: Object.freeze({ ...lots.lots }),
    serials: Object.freeze({
      ...lots.serials,
      reversalConflicts: ledger.reversalSerialConflicts,
    }),
    post: ledger.post,
    reverse: ledger.reverse,
    isSuperseded: ledger.isSuperseded,
    reversalShortages: ledger.reversalShortages,
    reserve: ledger.reserve,
    release: ledger.release,
    reservation: ledger.reservation,
    reservations: ledger.reservations,
    available: ledger.available,
    sellable: ledger.sellable,
    unsellableLocation: ledger.unsellableLocation,
    onHand: ledger.onHand,
    averageCost: ledger.averageCost,
    movement: ledger.movement,
    movementsOf: ledger.movementsOf,
    movementKind: (kind) => x.movementKinds.get(kind) ?? null,
    allocate: createAllocate(x, catalog),
    count: Object.freeze(createCount(x)),
    goods: Object.freeze(createGoods(x, catalog, lots, ledger)),
    queries: Object.freeze(createQueries(x)),
    verify: derived.verify,
    rebuild: (variantIds = null) => {
      derived.rebuild(variantIds);
    },
    onProductEvent: createProductHooks(x),
  });
};

export { createStockService };
export type { StockService, StockServiceOptions };
