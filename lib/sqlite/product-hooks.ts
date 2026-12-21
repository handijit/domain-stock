import type { ProductEvent } from "@handijitcom/domain-product";

import { fillText, HELD_SERIAL_STATUSES } from "@handijitcom/domain-stock";

import type { Internals } from "./context";

const HELD = [...HELD_SERIAL_STATUSES, "reserved"]
  .map((status) => `'${status}'`)
  .join(", ");

/** A movement (alias `m`) that neither was undone nor undoes another. */
const STANDING =
  "m.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id)";

/**
 * The ledger's answer to the product card's events (stock extraction §5.2, data contract §3.2):
 * the program passes it to `createProductService`'s `onEvent` (through `@handijitcom/engine-kit`'s
 * hooks), so a card change the ledger cannot carry is refused in the same transaction:
 *
 * - a product that moved keeps its base unit and its tracking (1.x `product.service`);
 * - a serial format with a rule (an IMEI, a program's) is refused while a serial number in stock
 *   does not fit it;
 * - a product or a variant with a movement that stands is not removed: one whose every movement was
 *   undone (an import's opening stock taken back) may go, its rows stay in the ledger;
 * - a product unit any movement was entered in is not removed.
 */
const createProductHooks =
  (x: Internals) =>
  (event: ProductEvent): void => {
    const { texts } = x;
    const moved = (sql: string, ...params: string[]): boolean =>
      x.get(`SELECT 1 AS found WHERE EXISTS (${sql})`, ...params) !== undefined;
    const productMoved = (productId: string): boolean =>
      moved(
        "SELECT 1 FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id WHERE v.product_id = ?",
        productId
      );
    switch (event.type) {
      case "product.product.saving": {
        const before = event.before;
        if (before === null) return;
        const tracking = event.input.tracking ?? "none";
        if (productMoved(before.id)) {
          if (before.baseUnitId !== event.input.baseUnitId)
            event.refuse(texts.products.baseUnitMoved, "baseUnitId");
          if (before.tracking !== tracking)
            event.refuse(texts.products.trackingMoved, "tracking");
        }
        const format =
          tracking === "serial"
            ? (event.input.serialFormat ?? before.serialFormat)
            : "free";
        const rule = x.serialFormats.get(format);
        if (rule === undefined) return;
        const problemOf = (serial: string): string | null =>
          rule.check(serial, texts);
        const wrong = x
          .all<{ serial_no: string }>(
            `SELECT s.serial_no FROM stock_serial s JOIN stock_serial_state st ON st.serial_id = s.id
             JOIN product_variant v ON v.id = s.variant_id
             WHERE v.product_id = ? AND st.status IN (${HELD}) ORDER BY s.serial_key`,
            before.id
          )
          .find((serial) => problemOf(serial.serial_no) !== null);
        if (wrong !== undefined) {
          const problem = problemOf(wrong.serial_no) as string;
          event.refuse(
            rule.inStock?.(wrong.serial_no, problem, texts) ??
              fillText(texts.products.formatInStock, {
                serial: wrong.serial_no,
                problem,
              }),
            "serialFormat"
          );
        }
        return;
      }
      case "product.product.removing":
        if (
          moved(
            `SELECT 1 FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id
             WHERE v.product_id = ? AND ${STANDING}`,
            event.productId
          )
        )
          event.refuse(texts.products.removeMoved);
        return;
      case "product.variant.removing":
        if (
          moved(
            `SELECT 1 FROM stock_movement m WHERE m.variant_id = ? AND ${STANDING}`,
            event.variantId
          )
        )
          event.refuse(
            fillText(texts.products.removeVariantMoved, { sku: event.sku }),
            "variants"
          );
        return;
      case "product.product_unit.removing":
        if (
          moved(
            "SELECT 1 FROM stock_movement WHERE product_unit_id = ?",
            event.productUnitId
          )
        )
          event.refuse(texts.products.removeUnitMoved, "units");
        return;
      default:
        return;
    }
  };

export { createProductHooks };
