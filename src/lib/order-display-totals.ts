import { cartLineAmountRupees } from "@/lib/cart-helpers";
import { publicCatalogSku } from "@/lib/catalog-sku";
import { getPool } from "@/lib/wallet-ledger";

export type OrderDisplayTotals = {
  itemsSubtotal: number;
  shipping: number;
  coinDiscount: number;
  oweg10Discount: number;
  promoDiscount: number;
  promoCode: string | null;
  grandTotal: number;
};

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function readSummaryAmount(order: Record<string, unknown>, key: string): number {
  const summary = order.summary as Record<string, unknown> | undefined;
  if (!summary) return 0;

  const direct = toNumber(summary[key]);
  if (direct > 0) return direct;

  const totals = summary.totals as Record<string, unknown> | undefined;
  return toNumber(totals?.[key]);
}

export async function enrichOrderWithSummaryTotals(
  order: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const orderId = typeof order.id === "string" ? order.id : undefined;
  if (!orderId || !(process.env.STOREFRONT_DATABASE_URL || process.env.DATABASE_URL)) return order;

  try {
    const pool = getPool();
    const summaryRes = await pool.query(
      `SELECT summary.totals, placed.metadata
       FROM order_summary AS summary
       LEFT JOIN "order" AS placed ON placed.id = summary.order_id
       WHERE summary.order_id = $1 LIMIT 1`,
      [orderId]
    );
    const totals = summaryRes.rows[0]?.totals as Record<string, unknown> | undefined;
    if (!totals || typeof totals !== "object") return order;

    const dbMetadata = (summaryRes.rows[0]?.metadata || {}) as Record<string, unknown>;

    return {
      ...order,
      metadata: {
        ...(typeof order.metadata === "object" && order.metadata !== null
          ? (order.metadata as Record<string, unknown>)
          : {}),
        ...dbMetadata,
      },
      summary: {
        ...(typeof order.summary === "object" && order.summary !== null
          ? (order.summary as Record<string, unknown>)
          : {}),
        totals,
        ...totals,
      },
    };
  } catch {
    return order;
  }
}

export async function enrichOrdersWithSummaryTotals(
  orders: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> {
  if (!orders.length || !(process.env.STOREFRONT_DATABASE_URL || process.env.DATABASE_URL)) return orders;

  const orderIds = orders
    .map((order) => (typeof order.id === "string" ? order.id : undefined))
    .filter((id): id is string => Boolean(id));
  if (!orderIds.length) return orders;

  try {
    const pool = getPool();
    const [summaryRes, orderRes] = await Promise.all([
      pool.query(`SELECT order_id, totals FROM order_summary WHERE order_id = ANY($1::text[])`, [
        orderIds,
      ]),
      pool.query(`SELECT id, metadata FROM "order" WHERE id = ANY($1::text[])`, [orderIds]),
    ]);

    const summaryByOrderId = new Map<string, Record<string, unknown>>();
    for (const row of summaryRes.rows) {
      if (row.totals && typeof row.totals === "object") {
        summaryByOrderId.set(String(row.order_id), row.totals as Record<string, unknown>);
      }
    }

    const metadataByOrderId = new Map<string, Record<string, unknown>>();
    for (const row of orderRes.rows) {
      metadataByOrderId.set(String(row.id), (row.metadata || {}) as Record<string, unknown>);
    }

    return orders.map((order) => {
      const orderId = typeof order.id === "string" ? order.id : undefined;
      if (!orderId) return order;

      const totals = summaryByOrderId.get(orderId);
      const dbMetadata = metadataByOrderId.get(orderId);
      if (!totals && !dbMetadata) return order;

      return {
        ...order,
        metadata: {
          ...(typeof order.metadata === "object" && order.metadata !== null
            ? (order.metadata as Record<string, unknown>)
            : {}),
          ...(dbMetadata || {}),
        },
        ...(totals
          ? {
              summary: {
                ...(typeof order.summary === "object" && order.summary !== null
                  ? (order.summary as Record<string, unknown>)
                  : {}),
                totals,
                ...totals,
              },
            }
          : {}),
      };
    });
  } catch {
    return orders;
  }
}

/** Vendor-only cancel fields must never reach the customer browser/API. */
const CUSTOMER_HIDDEN_CANCEL_META_KEYS = [
  "vendor_cancel_message",
  "cancellation_note",
  "admin_cancel_note",
] as const

export function sanitizeOrderMetadataForCustomer(
  metadata: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...metadata }
  for (const key of CUSTOMER_HIDDEN_CANCEL_META_KEYS) {
    delete next[key]
  }
  // Keep only the customer-facing cancel message. Never fall back to a vendor note.
  const customerReason =
    (typeof next.customer_cancel_reason === "string" && next.customer_cancel_reason.trim()) ||
    (typeof next.cancellation_reason === "string" && next.cancellation_reason.trim()) ||
    ""
  if (customerReason) {
    next.customer_cancel_reason = customerReason
    next.cancellation_reason = customerReason
  } else {
    delete next.customer_cancel_reason
    delete next.cancellation_reason
  }
  return next
}

export function normalizeOrderForCustomer(order: Record<string, unknown>): Record<string, unknown> {
  const metadata = sanitizeOrderMetadataForCustomer(
    (order.metadata && typeof order.metadata === "object"
      ? order.metadata
      : {}) as Record<string, unknown>
  );

  const currency =
    typeof order.currency_code === "string" ? order.currency_code : undefined;
  const seenItemIds = new Set<string>();

  const items = Array.isArray(order.items)
    ? order.items
        .map((item) => {
          const record = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
          const lineTotal = resolveOrderLineAmount(record, currency);
          const quantity = Math.max(1, Number(record.quantity) || 1);
          const itemId = record.id != null ? String(record.id) : "";
          const variantRecord =
            record.variant && typeof record.variant === "object"
              ? (record.variant as Record<string, unknown>)
              : null;
          const itemMetadata =
            record.metadata && typeof record.metadata === "object"
              ? (record.metadata as Record<string, unknown>)
              : null;
          const variantId =
            (typeof record.variant_id === "string" && record.variant_id) ||
            (variantRecord && typeof variantRecord.id === "string" ? variantRecord.id : undefined) ||
            (itemMetadata && typeof itemMetadata.variant_id === "string"
              ? itemMetadata.variant_id
              : undefined);
          const product = variantRecord?.product as { id?: string; handle?: string; metadata?: Record<string, unknown> } | undefined;
          const sku = publicCatalogSku(record.variant_sku || variantRecord?.sku, product?.metadata);
          const productId =
            (typeof record.product_id === "string" && record.product_id) ||
            (typeof variantRecord?.product_id === "string" && variantRecord.product_id) ||
            (typeof product?.id === "string" && product.id);
          const productHandle =
            (typeof record.product_handle === "string" && record.product_handle) ||
            (typeof product?.handle === "string" && product.handle);

          return {
            id: record.id,
            title: (record.title as string) || (record.product_title as string),
            quantity: record.quantity,
            unit_price: lineTotal / quantity,
            total: lineTotal,
            thumbnail: (record.thumbnail as string) || (record.image_url as string),
            ...(variantId ? { variant_id: variantId } : {}),
            ...(sku ? { variant_sku: sku } : {}),
            ...(productId ? { product_id: productId } : {}),
            ...(productHandle ? { product_handle: productHandle } : {}),
            _itemId: itemId,
          };
        })
        .filter((item) => {
          const id = item._itemId;
          if (!id) return true;
          if (seenItemIds.has(id)) return false;
          seenItemIds.add(id);
          return true;
        })
        .map(({ _itemId, ...item }) => item)
    : Array.isArray(order.items)
      ? order.items
      : [];

  const displayTotals = resolveOrderDisplayTotals(order);
  const payment_status = formatOrderPaymentStatus(order);

  return {
    ...order,
    total: displayTotals.grandTotal,
    subtotal: displayTotals.itemsSubtotal,
    shipping_total: displayTotals.shipping,
    payment_status,
    fulfillment_status: formatOrderFulfillmentStatus(
      typeof order.fulfillment_status === "string" ? order.fulfillment_status : undefined
    ),
    items,
    metadata,
    display_totals: displayTotals,
  };
}

export function resolveOrderLineAmount(
  item: Record<string, unknown>,
  currencyCode?: string
): number {
  const qty = Math.max(1, toNumber(item.quantity) || 1);
  const unitPrice = toNumber(item.unit_price);

  // Medusa order line items are stored in rupees for this project (e.g. 432).
  if (unitPrice > 0 && unitPrice < 10000) {
    return unitPrice * qty;
  }

  return cartLineAmountRupees(item, currencyCode);
}

export function resolveOrderDisplayTotals(order: Record<string, unknown>): OrderDisplayTotals {
  const metadata = (order.metadata && typeof order.metadata === "object"
    ? order.metadata
    : {}) as Record<string, unknown>;
  const currency = typeof order.currency_code === "string" ? order.currency_code : "INR";

  const items = Array.isArray(order.items) ? order.items : [];
  let itemsSubtotal = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    itemsSubtotal += resolveOrderLineAmount(item as Record<string, unknown>, currency);
  }

  const coinDiscount =
    toNumber(metadata.coin_discount_rupees) || toNumber(metadata.coins_discounted);
  const oweg10Discount = toNumber(metadata.oweg10_discount_rupees);
  const promoDiscount =
    toNumber(metadata.promo_discount_rupees) ||
    (toNumber(metadata.promo_discount_minor) > 0
      ? toNumber(metadata.promo_discount_minor) / 100
      : 0);
  const promoCode =
    typeof metadata.promo_code === "string" && metadata.promo_code.trim()
      ? metadata.promo_code.trim().toUpperCase()
      : null;

  const summaryTotal =
    readSummaryAmount(order, "current_order_total") ||
    readSummaryAmount(order, "original_order_total") ||
    readSummaryAmount(order, "accounting_total");

  const hasExplicitShipping = Object.prototype.hasOwnProperty.call(
    metadata,
    "expected_shipping_price"
  );
  const shippingFromMetadata = toNumber(metadata.expected_shipping_price);
  const paidFromMeta =
    toNumber(metadata.razorpay_amount_minor) > 0
      ? toNumber(metadata.razorpay_amount_minor) / 100
      : toNumber(metadata.medusa_total_minor) > 0
        ? toNumber(metadata.medusa_total_minor) / 100
        : 0;

  const metadataPayable = Math.max(
    0,
    itemsSubtotal + (hasExplicitShipping ? shippingFromMetadata : 0) - coinDiscount - oweg10Discount - promoDiscount
  );

  const discountsTotal = coinDiscount + oweg10Discount + promoDiscount;
  const rawTotal = toNumber(order.total);

  let grandTotal = 0;
  // Prefer authoritative checkout charge when discounts exist — summary often lags.
  if (paidFromMeta > 0 && discountsTotal > 0) {
    grandTotal = paidFromMeta;
  } else if (discountsTotal > 0 && metadataPayable > 0) {
    grandTotal = metadataPayable;
  } else if (summaryTotal > 0) {
    grandTotal = summaryTotal;
  } else if (metadataPayable > 0) {
    grandTotal = metadataPayable;
  } else if (rawTotal > 0) {
    grandTotal = rawTotal;
  }

  // If summary still shows pre-discount total while metadata proves discount, trust metadata.
  if (
    discountsTotal > 0 &&
    summaryTotal > 0 &&
    paidFromMeta > 0 &&
    Math.abs(summaryTotal - paidFromMeta - discountsTotal) < 0.05
  ) {
    grandTotal = paidFromMeta;
  }

  let shipping = hasExplicitShipping ? shippingFromMetadata : 0;
  if (!hasExplicitShipping && grandTotal > 0 && itemsSubtotal > 0) {
    shipping = Math.max(
      0,
      grandTotal - itemsSubtotal + coinDiscount + oweg10Discount + promoDiscount
    );
  }
  if (!hasExplicitShipping && shipping <= 0) {
    shipping = toNumber(order.shipping_total);
  }

  return {
    itemsSubtotal,
    shipping,
    coinDiscount,
    oweg10Discount,
    promoDiscount,
    promoCode,
    grandTotal,
  };
}

export function formatOrderPaymentStatus(order: Record<string, unknown>): string {
  const metadata = (order.metadata || {}) as Record<string, unknown>;
  const razorpayStatus =
    typeof metadata.razorpay_payment_status === "string"
      ? metadata.razorpay_payment_status.toLowerCase()
      : "";
  const payment = typeof order.payment_status === "string" ? order.payment_status.toLowerCase() : "";

  if (razorpayStatus === "captured" || payment === "captured" || payment === "paid") return "Paid";
  if (payment === "partially_captured") return "Partially paid";
  if (payment === "refunded" || payment === "partially_refunded") return "Refunded";
  if (payment === "canceled" || payment === "cancelled") return "Cancelled";
  if (payment === "awaiting" || payment === "pending" || payment === "not_paid") return "Pending";
  return payment.replace(/_/g, " ") || "Pending";
}

export function formatOrderFulfillmentStatus(status?: string): string {
  const value = (status || "processing").toLowerCase();
  if (value === "not_fulfilled") return "Not fulfilled";
  if (value === "partially_fulfilled") return "Partially fulfilled";
  return value.replace(/_/g, " ");
}
