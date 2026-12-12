import type { VariantId } from "@handijitcom/domain-product";

import type {
  LocationId,
  LotId,
  MovementId,
  SerialId,
  WarehouseId,
} from "./ids";
import type { LotStatus, MovementSource } from "./model";

/**
 * Says no to the write an event announces: the sentence the user reads, and the form field it
 * belongs to. Every refusal of one write is collected and answered together.
 */
type Refuse = (message: string, field?: string) => void;

/**
 * What the module tells the program inside each write's transaction (data contract §3.2,
 * `@handijitcom/engine-kit`'s event hooks). The `…ing` events come before the write and carry
 * `refuse`; a hook that throws undoes the whole write. The others come after it.
 */
type StockEvent =
  /** Movements were written: the marketplace's stock push, the engine's dirty marks. */
  | {
      readonly type: "stock.movement.posted";
      readonly source: MovementSource | null;
      readonly movementIds: readonly MovementId[];
      readonly variantIds: readonly VariantId[];
    }
  /** What a source holds of a variant in a warehouse changed. */
  | {
      readonly type: "stock.reservation.changed";
      readonly source: MovementSource;
      readonly variantId: VariantId;
      readonly warehouseId: WarehouseId;
    }
  /**
   * A warehouse is about to be removed: the engine refuses one its documents or counts name
   * (the module itself refuses one with movements or serial numbers, and a virtual one).
   */
  | {
      readonly type: "stock.warehouse.removing";
      readonly warehouseId: WarehouseId;
      readonly refuse: Refuse;
    }
  /** A location is about to be removed: the engine refuses one its documents or counts name. */
  | {
      readonly type: "stock.location.removing";
      readonly locationId: LocationId;
      readonly warehouseId: WarehouseId;
      readonly refuse: Refuse;
    }
  /** Lots changed state (quarantined after their use-by date, released, blocked). */
  | {
      readonly type: "stock.lot.status_changed";
      readonly lotIds: readonly LotId[];
      readonly status: LotStatus;
    }
  /** A serial number's state was recorded beside its ledger (lost, consumed). */
  | {
      readonly type: "stock.serial.state_recorded";
      readonly serialId: SerialId;
    };

/** The type names of `StockEvent`. */
type StockEventType = StockEvent["type"];

export type { Refuse, StockEvent, StockEventType };
