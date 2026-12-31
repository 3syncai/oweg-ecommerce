import {
  extractCartItems,
  extractCartObject,
  type CartApiPayload,
} from "@/lib/cart-helpers";

type OptimisticAddInput = {
  variant_id: string;
  quantity?: number;
  title?: string;
  unit_price?: number;
  thumbnail?: string;
};

function variantIdOf(item: CartApiPayload): string {
  if (item.variant_id != null && String(item.variant_id).trim()) return String(item.variant_id);
  const variant = item.variant;
  if (variant && typeof variant === "object" && "id" in variant && (variant as { id?: unknown }).id != null) {
    return String((variant as { id: unknown }).id);
  }
  return "";
}

/** Instant cart snapshot so Add to Cart can show quantity before Medusa returns. */
export function applyOptimisticCartAdd(
  payload: CartApiPayload | undefined,
  input: OptimisticAddInput
): CartApiPayload {
  const quantity = Math.max(1, Number(input.quantity) || 1);
  const cart = {
    ...(extractCartObject(payload) || { id: null }),
  } as Record<string, unknown>;
  const items = extractCartItems(payload).map((item) => ({ ...item }));
  const index = items.findIndex((item) => variantIdOf(item) === input.variant_id);
  if (index >= 0) {
    items[index] = {
      ...items[index],
      quantity: Math.max(0, Number(items[index].quantity) || 0) + quantity,
    };
  } else {
    items.push({
      id: `optimistic_${input.variant_id}`,
      variant_id: input.variant_id,
      quantity,
      title: input.title,
      unit_price: input.unit_price,
      thumbnail: input.thumbnail,
    });
  }
  cart.items = items;
  return { ...(payload || {}), cart };
}
