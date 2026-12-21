import type { Id } from "@handijitcom/data";
import type { Kurus, Price4, Qty4 } from "@handijitcom/decimal";
import type { AccountId, VariantId } from "@handijitcom/domain-product";
import { describe, expectTypeOf, test } from "vitest";

import type {
  BuiltinMovementKind,
  ItemPolicy,
  LocationId,
  MovementId,
  MovementKind,
  StockErrorCode,
  StockEvent,
  StockEventType,
  WarehouseId,
} from "../lib/index";
import type { StockService } from "../lib/sqlite";

describe("type surface", () => {
  test("should brand the ids by entity and keep them plain strings", () => {
    expectTypeOf<WarehouseId>().toEqualTypeOf<Id<"stock.warehouse">>();
    expectTypeOf<MovementId>().toEqualTypeOf<Id<"stock.movement">>();
    expectTypeOf<LocationId>().not.toEqualTypeOf<WarehouseId>();
    expectTypeOf<WarehouseId>().toExtend<string>();
    expectTypeOf<ItemPolicy["supplierId"]>().toEqualTypeOf<AccountId | null>();
  });

  test("should take a program's movement kind beside the shipped ones", () => {
    expectTypeOf<"receipt">().toExtend<BuiltinMovementKind>();
    expectTypeOf<"assembly">().toExtend<MovementKind>();
    expectTypeOf<"assembly">().not.toExtend<BuiltinMovementKind>();
  });

  test("should keep the contract's scaled numbers", () => {
    type Figures = ReturnType<StockService["available"]>;
    expectTypeOf<Figures>().toEqualTypeOf<Qty4>();
    expectTypeOf<
      ReturnType<StockService["averageCost"]>
    >().toEqualTypeOf<Price4>();
    expectTypeOf<
      ReturnType<StockService["warehouses"]["list"]>[number]["value"]
    >().toEqualTypeOf<Kurus>();
  });

  test("should narrow an event by its type, with refuse only on the announcing ones", () => {
    expectTypeOf<StockEventType>().toEqualTypeOf<
      | "stock.movement.posted"
      | "stock.reservation.changed"
      | "stock.warehouse.removing"
      | "stock.location.removing"
      | "stock.lot.status_changed"
      | "stock.serial.state_recorded"
    >();
    type Posted = Extract<StockEvent, { type: "stock.movement.posted" }>;
    expectTypeOf<Posted["variantIds"]>().toEqualTypeOf<readonly VariantId[]>();
    type Removing = Extract<StockEvent, { type: "stock.warehouse.removing" }>;
    expectTypeOf<Removing["refuse"]>().toBeFunction();
  });

  test("should name the refusal codes, the policy's own beside the contract's", () => {
    expectTypeOf<StockErrorCode>().toEqualTypeOf<
      "INVALID" | "NOT_FOUND" | "CONFLICT" | "WRONG_STATUS" | "BLOCKED"
    >();
  });
});
