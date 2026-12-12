/**
 * The key `allocate` counts what a document's earlier lines took by: a variant on a location in
 * a lot (`""` for none).
 */
const allocationKey = (
  variantId: string,
  locationId: string | null,
  lotId: string | null
): string => `${variantId}:${locationId ?? ""}:${lotId ?? ""}`;

export default allocationKey;
