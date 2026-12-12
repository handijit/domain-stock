import type { Id } from "@handijitcom/data";

// The ids of the module's records: UUIDv7 text (data contract §2.3), branded with the record
// type (`<short name>.<entity>`, catalog §2.6) so one cannot be passed for another. The brand
// lives only in the type checker. The product card's ids come from @handijitcom/domain-product.

/** A warehouse, a shop, a vehicle or a virtual warehouse (`stock_warehouse`). */
type WarehouseId = Id<"stock.warehouse">;
/** A location (shelf) of a warehouse (`stock_location`). */
type LocationId = Id<"stock.location">;
/** A variant's reorder settings and default location in one warehouse (`stock_item_policy`). */
type ItemPolicyId = Id<"stock.item_policy">;
/** A lot of a product (`stock_lot`). */
type LotId = Id<"stock.lot">;
/** A serial number of a variant (`stock_serial`). */
type SerialId = Id<"stock.serial">;
/** A state of a serial number the ledger alone does not tell (`stock_serial_event`). */
type SerialEventId = Id<"stock.serial_event">;
/** Why stock moved: a scrap, a count difference, a return (`stock_reason`). */
type ReasonId = Id<"stock.reason">;
/** One line of the stock ledger (`stock_movement`). */
type MovementId = Id<"stock.movement">;
/** What a source (a marketplace order line) holds of a variant in a warehouse (`stock_reservation`). */
type ReservationId = Id<"stock.reservation">;

export type {
  ItemPolicyId,
  LocationId,
  LotId,
  MovementId,
  ReasonId,
  ReservationId,
  SerialEventId,
  SerialId,
  WarehouseId,
};
