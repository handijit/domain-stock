import type { FieldIssue } from "@handijitcom/data";
import { uniqueKey } from "@handijitcom/data";
import type { Kurus, Qty4 } from "@handijitcom/decimal";
import type { VariantId } from "@handijitcom/domain-product";
import { compareTr, sortKeyTr } from "@handijitcom/tr";

import {
  ACCOUNT_TYPE,
  invalidFields,
  LOCATION_KINDS,
  REASON_SCOPES,
  STATUSES,
  WAREHOUSE_KINDS,
} from "@handijitcom/domain-stock";
import type {
  ItemPolicy,
  ItemPolicyInput,
  Location,
  LocationId,
  LocationInput,
  LocationRangeInput,
  Reason,
  ReasonId,
  ReasonInput,
  ReasonScope,
  VirtualKind,
  Warehouse,
  WarehouseId,
  WarehouseInput,
} from "@handijitcom/domain-stock";

import { bool, required } from "./context";
import type { Internals } from "./context";
import { virtualWarehouseId } from "./fixed-ids";

// Warehouses (the four virtual ones fixed), their locations, a variant's settings per warehouse
// and the reasons (1.x `catalog.service`'s warehouse, shelf and reason parts).

type WarehouseRow = {
  id: string;
  version: number;
  code: string;
  name: string;
  kind: Warehouse["kind"];
  virtual_kind: VirtualKind | null;
  is_addressed: number;
  is_remote: number;
  address: string;
  status: Warehouse["status"];
  sort: number;
  location_count: number;
  item_count: number;
  value: number;
};

type LocationRow = {
  id: string;
  version: number;
  warehouse_id: string;
  code: string;
  zone: string;
  kind: Location["kind"];
  pick_order: number;
  status: Location["status"];
  parent_id: string | null;
  item_count: number;
};

type PolicyRow = {
  id: string;
  version: number;
  variant_id: string;
  warehouse_id: string;
  min_qty: number | null;
  max_qty: number | null;
  order_multiple: number | null;
  lead_days: number | null;
  supplier_id: string | null;
  default_location_id: string | null;
};

const toPolicy = (row: PolicyRow): ItemPolicy => ({
  id: row.id,
  version: row.version,
  variantId: row.variant_id,
  warehouseId: row.warehouse_id,
  minQty: row.min_qty as Qty4 | null,
  maxQty: row.max_qty as Qty4 | null,
  orderMultiple: row.order_multiple as Qty4 | null,
  leadDays: row.lead_days,
  supplierId: row.supplier_id,
  defaultLocationId: row.default_location_id,
});

const isOneOf = <T extends string>(
  list: readonly T[],
  value: unknown
): value is T => (list as readonly unknown[]).includes(value);

/** Warehouses, locations, item policies and reasons. */
type Catalog = {
  readonly warehouses: {
    readonly list: (options?: { includeVirtual?: boolean }) => Warehouse[];
    readonly get: (id: WarehouseId) => Warehouse | null;
    readonly save: (input: WarehouseInput) => WarehouseId;
    readonly remove: (id: WarehouseId) => void;
    readonly virtual: (kind: VirtualKind) => WarehouseId;
    readonly countActive: () => number;
  };
  readonly locations: {
    readonly list: (warehouseId: WarehouseId) => Location[];
    readonly get: (id: LocationId) => Location | null;
    readonly save: (input: LocationInput) => LocationId;
    readonly createRange: (input: LocationRangeInput) => number;
    readonly remove: (id: LocationId) => void;
  };
  readonly policies: {
    readonly get: (
      variantId: VariantId,
      warehouseId: WarehouseId
    ) => ItemPolicy | null;
    readonly list: (variantId: VariantId) => ItemPolicy[];
    readonly save: (input: ItemPolicyInput) => ItemPolicy | null;
    readonly defaultLocation: (
      variantId: VariantId,
      warehouseId: WarehouseId
    ) => LocationId | null;
  };
  readonly reasons: {
    readonly list: (scope?: ReasonScope | null) => Reason[];
    readonly get: (id: ReasonId) => Reason | null;
    readonly save: (input: ReasonInput) => ReasonId;
  };
};

const createCatalog = (x: Internals): Catalog => {
  const { texts, stores } = x;
  const tw = texts.warehouses;
  const tl = texts.locations;

  // --------------------------------------------------------------------- warehouses ---

  const warehouseRows = (where: string, ...params: string[]): WarehouseRow[] =>
    x.all<WarehouseRow>(
      `SELECT w.*, (SELECT COUNT(*) FROM stock_location WHERE warehouse_id = w.id AND deleted_at IS NULL) AS location_count,
              (SELECT COUNT(*) FROM stock_summary WHERE warehouse_id = w.id AND quantity <> 0) AS item_count,
              COALESCE((SELECT SUM(value) FROM stock_summary WHERE warehouse_id = w.id), 0) AS value
       FROM stock_warehouse w WHERE w.deleted_at IS NULL ${where}
       ORDER BY w.sort, w.name_sort, w.id`,
      ...params
    );

  const toWarehouse = (row: WarehouseRow): Warehouse => ({
    id: row.id,
    version: row.version,
    code: row.code,
    name: row.name,
    kind: row.kind,
    virtualKind: row.virtual_kind,
    isAddressed: bool(row.is_addressed),
    isRemote: bool(row.is_remote),
    address: row.address,
    status: row.status,
    sort: row.sort,
    locationCount: row.location_count,
    itemCount: row.item_count,
    value: row.value as Kurus,
  });

  /** The warehouses in their order (then by name, the Turkish way); the virtual ones on request. */
  const listWarehouses = (
    options: { includeVirtual?: boolean } = {}
  ): Warehouse[] =>
    warehouseRows(
      options.includeVirtual === true ? "" : "AND w.virtual_kind IS NULL"
    ).map(toWarehouse);

  /** One live warehouse, or null. */
  const getWarehouse = (id: WarehouseId): Warehouse | null => {
    const [row] = warehouseRows("AND w.id = ?", id);
    return row === undefined ? null : toWarehouse(row);
  };

  /** A virtual warehouse's fixed id (`transit`, `custody`, `scrap`, `quarantine`). */
  const virtual = (kind: VirtualKind): WarehouseId => virtualWarehouseId(kind);

  const checkWarehouse = (input: WarehouseInput): FieldIssue[] => {
    const issues: FieldIssue[] = [];
    const code = required(input.code);
    if (code === "") issues.push({ field: "code", message: tw.codeRequired });
    if (required(input.name) === "")
      issues.push({ field: "name", message: tw.nameRequired });
    if (
      input.kind !== undefined &&
      !isOneOf(WAREHOUSE_KINDS.slice(0, 3), input.kind)
    )
      throw new TypeError(
        `warehouses.save: unknown kind ${String(input.kind)}`
      );
    if (input.status !== undefined && !isOneOf(STATUSES, input.status))
      throw new TypeError(
        `warehouses.save: unknown status ${String(input.status)}`
      );
    if (code !== "") {
      const owner = x.get<{ id: string }>(
        "SELECT id FROM stock_warehouse WHERE code_key = ? AND deleted_at IS NULL",
        uniqueKey(code)
      );
      if (owner !== undefined && owner.id !== input.id)
        issues.push({ field: "code", message: tw.codeTaken });
    }
    return issues;
  };

  /** Adds or changes a warehouse; answers its id. A virtual warehouse stays as it is. */
  const saveWarehouse = (input: WarehouseInput): WarehouseId =>
    x.data.transaction(() => {
      const current =
        input.id === null
          ? undefined
          : x.get<{ version: number; virtual_kind: string | null }>(
              "SELECT version, virtual_kind FROM stock_warehouse WHERE id = ? AND deleted_at IS NULL",
              input.id
            );
      if (input.id !== null && current === undefined)
        x.fail("NOT_FOUND", tw.notFound);
      if (current !== undefined && current.virtual_kind !== null)
        x.fail("INVALID", tw.virtualLocked);
      const issues = checkWarehouse(input);
      if (issues.length > 0) throw invalidFields(issues, tw.notFound);
      const code = required(input.code);
      const name = required(input.name);
      const values = {
        code,
        code_key: uniqueKey(code),
        name,
        name_sort: sortKeyTr(name),
        kind: input.kind ?? "warehouse",
        is_addressed: input.isAddressed === true,
        address: input.address ?? "",
        status: input.status ?? "active",
      };
      if (input.id === null || current === undefined) {
        const sort = (
          x.get<{ n: number }>(
            "SELECT COUNT(*) AS n FROM stock_warehouse WHERE virtual_kind IS NULL"
          ) as { n: number }
        ).n;
        return stores.warehouse.insert({
          ...values,
          is_remote: input.isRemote === true,
          sort,
        }).id as WarehouseId;
      }
      stores.warehouse.update(input.id, input.version ?? current.version, {
        ...values,
        ...(input.isRemote === undefined ? {} : { is_remote: input.isRemote }),
      });
      return input.id;
    });

  /**
   * Removes a warehouse (soft delete): never a virtual one, one with movements or serial numbers
   * there, or one the engine refuses (`stock.warehouse.removing`: its documents, its counts).
   */
  const removeWarehouse = (id: WarehouseId): void =>
    x.data.transaction(() => {
      const row = x.get<{ version: number; virtual_kind: string | null }>(
        "SELECT version, virtual_kind FROM stock_warehouse WHERE id = ? AND deleted_at IS NULL",
        id
      );
      if (row === undefined) x.fail("NOT_FOUND", tw.notFound);
      const used =
        row.virtual_kind !== null ||
        x.get(
          `SELECT 1 AS used WHERE EXISTS (SELECT 1 FROM stock_movement WHERE warehouse_id = ?1)
             OR EXISTS (SELECT 1 FROM stock_serial_state WHERE warehouse_id = ?1)
             OR EXISTS (SELECT 1 FROM stock_reservation WHERE warehouse_id = ?1 AND released_at IS NULL AND deleted_at IS NULL AND quantity > 0)`,
          id
        ) !== undefined;
      if (used) x.fail("CONFLICT", tw.inUse);
      x.refuseAll(
        x.collect("id", (refuse) => {
          x.emit({ type: "stock.warehouse.removing", warehouseId: id, refuse });
        }),
        tw.inUse
      );
      stores.warehouse.remove(id, row.version);
    });

  /** The active real warehouses (the trial's `depo` counter). */
  const countActiveWarehouses = (): number =>
    (
      x.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM stock_warehouse WHERE virtual_kind IS NULL AND status = 'active' AND deleted_at IS NULL"
      ) as { n: number }
    ).n;

  // ----------------------------------------------------------------------- locations ---

  const locationRows = (where: string, ...params: string[]): LocationRow[] =>
    x.all<LocationRow>(
      `SELECT l.*, (SELECT COUNT(DISTINCT variant_id) FROM stock_balance WHERE location_key = l.id AND quantity <> 0) AS item_count
       FROM stock_location l WHERE l.deleted_at IS NULL ${where}
       ORDER BY l.pick_order, l.code_key, l.id`,
      ...params
    );

  const toLocation = (row: LocationRow): Location => ({
    id: row.id,
    version: row.version,
    warehouseId: row.warehouse_id,
    code: row.code,
    zone: row.zone,
    kind: row.kind,
    pickOrder: row.pick_order,
    status: row.status,
    parentId: row.parent_id,
    itemCount: row.item_count,
  });

  /** A warehouse's locations in picking order. */
  const listLocations = (warehouseId: WarehouseId): Location[] =>
    locationRows("AND l.warehouse_id = ?", warehouseId).map(toLocation);

  /** One live location, or null. */
  const getLocation = (id: LocationId): Location | null => {
    const [row] = locationRows("AND l.id = ?", id);
    return row === undefined ? null : toLocation(row);
  };

  /** The warehouse, refused when it is gone or virtual (a virtual warehouse has no locations). */
  const realWarehouse = (warehouseId: WarehouseId): void => {
    const row = x.get<{ virtual_kind: string | null }>(
      "SELECT virtual_kind FROM stock_warehouse WHERE id = ? AND deleted_at IS NULL",
      warehouseId
    );
    if (row === undefined) x.fail("NOT_FOUND", tw.notFound, "warehouseId");
    if (row.virtual_kind !== null)
      x.fail("INVALID", tl.virtualWarehouse, "warehouseId");
  };

  /** Adds or changes a location; answers its id. */
  const saveLocation = (input: LocationInput): LocationId =>
    x.data.transaction(() => {
      if (input.kind !== undefined && !isOneOf(LOCATION_KINDS, input.kind))
        throw new TypeError(
          `locations.save: unknown kind ${String(input.kind)}`
        );
      if (input.status !== undefined && !isOneOf(STATUSES, input.status))
        throw new TypeError(
          `locations.save: unknown status ${String(input.status)}`
        );
      const current =
        input.id === null
          ? undefined
          : x.get<{ version: number; warehouse_id: string }>(
              "SELECT version, warehouse_id FROM stock_location WHERE id = ? AND deleted_at IS NULL",
              input.id
            );
      if (input.id !== null && current === undefined)
        x.fail("NOT_FOUND", tl.notFound);
      const warehouseId = current?.warehouse_id ?? input.warehouseId;
      realWarehouse(warehouseId);
      const code = required(input.code);
      if (code === "") x.fail("INVALID", tl.codeRequired, "code");
      const owner = x.get<{ id: string }>(
        "SELECT id FROM stock_location WHERE warehouse_id = ? AND code_key = ? AND deleted_at IS NULL",
        warehouseId,
        uniqueKey(code)
      );
      if (owner !== undefined && owner.id !== input.id)
        x.fail("INVALID", tl.codeTaken, "code");
      const parentId = input.parentId ?? null;
      if (
        parentId !== null &&
        (parentId === input.id ||
          x.get(
            "SELECT 1 AS found FROM stock_location WHERE id = ? AND warehouse_id = ? AND deleted_at IS NULL",
            parentId,
            warehouseId
          ) === undefined)
      )
        x.fail("INVALID", tl.parentMissing, "parentId");
      // The locations are a tree: a location never goes under one of its own descendants.
      if (
        parentId !== null &&
        input.id !== null &&
        x.get(
          `WITH RECURSIVE up(id) AS (SELECT parent_id FROM stock_location WHERE id = ?1
             UNION SELECT l.parent_id FROM stock_location l JOIN up ON l.id = up.id)
           SELECT 1 AS found FROM up WHERE id = ?2`,
          parentId,
          input.id
        ) !== undefined
      )
        x.fail("INVALID", tl.parentCycle, "parentId");
      const values = {
        code,
        code_key: uniqueKey(code),
        zone: input.zone ?? "",
        kind: input.kind ?? "pick",
        pick_order: input.pickOrder ?? 0,
        status: input.status ?? "active",
        parent_id: parentId,
      };
      if (current === undefined)
        return stores.location.insert({ warehouse_id: warehouseId, ...values })
          .id as LocationId;
      stores.location.update(
        input.id as string,
        input.version ?? current.version,
        values
      );
      return input.id as LocationId;
    });

  /**
   * Makes `A-01` … `A-12` (and `A-01-1` … with levels) in one go; codes the warehouse has are
   * skipped. The warehouse becomes addressed. Answers how many were made.
   */
  const createLocationRange = (input: LocationRangeInput): number =>
    x.data.transaction(() => {
      realWarehouse(input.warehouseId);
      const prefix = required(input.prefix);
      if (prefix === "") x.fail("INVALID", tl.rangePrefix, "prefix");
      for (const [field, value] of [
        ["from", input.from],
        ["to", input.to],
      ] as const)
        if (!Number.isInteger(value) || value < 1 || value > 999)
          x.fail("INVALID", tl.rangeNumbers, field);
      if (
        !Number.isInteger(input.levels) ||
        input.levels < 0 ||
        input.levels > 20
      )
        x.fail("INVALID", tl.rangeLevels, "levels");
      if (!isOneOf(LOCATION_KINDS, input.kind))
        throw new TypeError(
          `locations.createRange: unknown kind ${String(input.kind)}`
        );
      const width = Math.max(2, String(Math.max(input.from, input.to)).length);
      let order = (
        x.get<{ n: number }>(
          "SELECT COALESCE(MAX(pick_order), 0) AS n FROM stock_location WHERE warehouse_id = ? AND deleted_at IS NULL",
          input.warehouseId
        ) as { n: number }
      ).n;
      const [low, high] =
        input.from <= input.to
          ? [input.from, input.to]
          : [input.to, input.from];
      let created = 0;
      for (let number = low; number <= high; number += 1) {
        const base = `${prefix}-${String(number).padStart(width, "0")}`;
        const codes =
          input.levels === 0
            ? [base]
            : Array.from(
                { length: input.levels },
                (_, level) => `${base}-${String(level + 1)}`
              );
        for (const code of codes) {
          order += 1;
          const taken = x.get(
            "SELECT 1 AS found FROM stock_location WHERE warehouse_id = ? AND code_key = ? AND deleted_at IS NULL",
            input.warehouseId,
            uniqueKey(code)
          );
          if (taken !== undefined) continue;
          stores.location.insert({
            warehouse_id: input.warehouseId,
            code,
            code_key: uniqueKey(code),
            zone: prefix,
            kind: input.kind,
            pick_order: order,
            status: "active",
            parent_id: null,
          });
          created += 1;
        }
      }
      if (created > 0) {
        const warehouse = x.get<{ version: number; is_addressed: number }>(
          "SELECT version, is_addressed FROM stock_warehouse WHERE id = ?",
          input.warehouseId
        ) as { version: number; is_addressed: number };
        if (warehouse.is_addressed !== 1)
          stores.warehouse.update(input.warehouseId, warehouse.version, {
            is_addressed: true,
          });
      }
      return created;
    });

  /**
   * Removes a location (soft delete): never one with movements, a serial number on it, a default
   * of an item, or one the engine refuses (`stock.location.removing`: documents, counts).
   */
  const removeLocation = (id: LocationId): void =>
    x.data.transaction(() => {
      const row = x.get<{ version: number; warehouse_id: string }>(
        "SELECT version, warehouse_id FROM stock_location WHERE id = ? AND deleted_at IS NULL",
        id
      );
      if (row === undefined) x.fail("NOT_FOUND", tl.notFound);
      const used = x.get(
        `SELECT 1 AS used WHERE EXISTS (SELECT 1 FROM stock_movement WHERE location_id = ?1)
           OR EXISTS (SELECT 1 FROM stock_serial_state WHERE location_id = ?1)
           OR EXISTS (SELECT 1 FROM stock_location WHERE parent_id = ?1 AND deleted_at IS NULL)`,
        id
      );
      if (used !== undefined) x.fail("CONFLICT", tl.inUse);
      x.refuseAll(
        x.collect("id", (refuse) => {
          x.emit({
            type: "stock.location.removing",
            locationId: id,
            warehouseId: row.warehouse_id,
            refuse,
          });
        }),
        tl.inUse
      );
      // A default location that goes is a default no more.
      for (const policy of x.all<{ id: string; version: number }>(
        "SELECT id, version FROM stock_item_policy WHERE default_location_id = ? AND deleted_at IS NULL",
        id
      ))
        stores.itemPolicy.update(policy.id, policy.version, {
          default_location_id: null,
        });
      stores.location.remove(id, row.version);
    });

  // ----------------------------------------------------------------- item policies ---

  const policyRow = (
    variantId: string,
    warehouseId: string
  ): PolicyRow | undefined =>
    x.get<PolicyRow>(
      `SELECT id, version, variant_id, warehouse_id, min_qty, max_qty, order_multiple, lead_days, supplier_id,
              default_location_id
       FROM stock_item_policy WHERE variant_id = ? AND warehouse_id = ? AND deleted_at IS NULL`,
      variantId,
      warehouseId
    );

  /** A variant's settings in a warehouse, or null. */
  const getPolicy = (
    variantId: VariantId,
    warehouseId: WarehouseId
  ): ItemPolicy | null => {
    const row = policyRow(variantId, warehouseId);
    return row === undefined ? null : toPolicy(row);
  };

  /** A variant's settings in every warehouse that has them. */
  const listPolicies = (variantId: VariantId): ItemPolicy[] =>
    x
      .all<PolicyRow>(
        `SELECT id, version, variant_id, warehouse_id, min_qty, max_qty, order_multiple, lead_days, supplier_id,
                default_location_id
         FROM stock_item_policy WHERE variant_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
        variantId
      )
      .map(toPolicy);

  /** Sets a variant's settings in a warehouse (added, changed, or removed when all are empty). */
  const savePolicy = (input: ItemPolicyInput): ItemPolicy | null =>
    x.data.transaction(() => {
      realWarehouse(input.warehouseId);
      const location = input.defaultLocationId ?? null;
      if (
        location !== null &&
        x.get(
          "SELECT 1 AS found FROM stock_location WHERE id = ? AND warehouse_id = ? AND deleted_at IS NULL",
          location,
          input.warehouseId
        ) === undefined
      )
        x.fail(
          "INVALID",
          texts.policies.locationElsewhere,
          "defaultLocationId"
        );
      const min = input.minQty ?? null;
      const max = input.maxQty ?? null;
      if (min !== null && max !== null && min > max)
        x.fail("INVALID", texts.policies.minAboveMax, "minQty");
      const values = {
        min_qty: min,
        max_qty: max,
        order_multiple: input.orderMultiple ?? null,
        lead_days: input.leadDays ?? null,
        supplier_type: input.supplierId == null ? null : ACCOUNT_TYPE,
        supplier_id: input.supplierId ?? null,
        default_location_id: location,
      };
      const empty = Object.values(values).every((value) => value === null);
      const current = policyRow(input.variantId, input.warehouseId);
      if (current === undefined) {
        if (empty) return null;
        stores.itemPolicy.insert({
          variant_id: input.variantId,
          warehouse_id: input.warehouseId,
          ...values,
        });
      } else if (empty) {
        stores.itemPolicy.remove(current.id, current.version);
        return null;
      } else stores.itemPolicy.update(current.id, current.version, values);
      return toPolicy(
        policyRow(input.variantId, input.warehouseId) as PolicyRow
      );
    });

  /** The location a variant goes to and comes from in a warehouse when a line names none. */
  const defaultLocation = (
    variantId: VariantId,
    warehouseId: WarehouseId
  ): LocationId | null =>
    policyRow(variantId, warehouseId)?.default_location_id ?? null;

  // ------------------------------------------------------------------------ reasons ---

  type ReasonRow = {
    id: string;
    version: number;
    scope: ReasonScope;
    name: string;
    is_active: number;
  };
  const toReason = (row: ReasonRow): Reason => ({
    id: row.id,
    version: row.version,
    scope: row.scope,
    name: row.name,
    isActive: bool(row.is_active),
  });

  /** The reasons, by scope and name (the Turkish way); one scope on request. */
  const listReasons = (scope: ReasonScope | null = null): Reason[] =>
    x
      .all<ReasonRow>(
        `SELECT id, version, scope, name, is_active FROM stock_reason WHERE deleted_at IS NULL
           ${scope === null ? "" : "AND scope = ?"} ORDER BY id`,
        ...(scope === null ? [] : [scope])
      )
      .sort(
        (a, b) => a.scope.localeCompare(b.scope) || compareTr(a.name, b.name)
      )
      .map(toReason);

  /** One live reason, or null. */
  const getReason = (id: ReasonId): Reason | null => {
    const row = x.get<ReasonRow>(
      "SELECT id, version, scope, name, is_active FROM stock_reason WHERE id = ? AND deleted_at IS NULL",
      id
    );
    return row === undefined ? null : toReason(row);
  };

  /** Adds or changes a reason; answers its id. */
  const saveReason = (input: ReasonInput): ReasonId =>
    x.data.transaction(() => {
      if (!isOneOf(REASON_SCOPES, input.scope))
        throw new TypeError(
          `reasons.save: unknown scope ${String(input.scope)}`
        );
      const name = required(input.name);
      if (name === "") x.fail("INVALID", texts.reasons.nameRequired, "name");
      const current =
        input.id === null
          ? undefined
          : x.get<{ version: number }>(
              "SELECT version FROM stock_reason WHERE id = ? AND deleted_at IS NULL",
              input.id
            );
      if (input.id !== null && current === undefined)
        x.fail("NOT_FOUND", texts.reasons.notFound);
      const owner = x.get<{ id: string }>(
        "SELECT id FROM stock_reason WHERE scope = ? AND name_key = ? AND deleted_at IS NULL",
        input.scope,
        uniqueKey(name)
      );
      if (owner !== undefined && owner.id !== input.id)
        x.fail("INVALID", texts.reasons.nameTaken, "name");
      const values = {
        scope: input.scope,
        name,
        name_key: uniqueKey(name),
        is_active: input.isActive ?? true,
      };
      if (current === undefined)
        return stores.reason.insert(values).id as ReasonId;
      stores.reason.update(
        input.id as string,
        input.version ?? current.version,
        values
      );
      return input.id as ReasonId;
    });

  return {
    warehouses: {
      list: listWarehouses,
      get: getWarehouse,
      save: saveWarehouse,
      remove: removeWarehouse,
      virtual,
      countActive: countActiveWarehouses,
    },
    locations: {
      list: listLocations,
      get: getLocation,
      save: saveLocation,
      createRange: createLocationRange,
      remove: removeLocation,
    },
    policies: {
      get: getPolicy,
      list: listPolicies,
      save: savePolicy,
      defaultLocation,
    },
    reasons: {
      list: listReasons,
      get: getReason,
      save: saveReason,
    },
  };
};

export { createCatalog };
export type { Catalog };
