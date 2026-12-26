import type { OrderAddress, OrderDetail, OrderItem } from "@/lib/order-types";

export function sanitizeTextInput(value: string, maxLength: number) {
  const withoutControlChars = [...value]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return (code >= 32 && code !== 127) || ch === "\n" || ch === "\t";
    })
    .join("");

  return withoutControlChars
    .replace(/\r/g, " ")
    .replace(/\n/g, " ")
    .replace(/\t/g, " ")
    .replace(/ +/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLength);
}

export const formatOrderDateTime = (value?: string) => {
  if (!value) return "";
  const d = new Date(value);
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export const formatOrderDate = (value?: string) => {
  if (!value) return "";
  const d = new Date(value);
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

export const formatOrderCurrency = (value?: number, currency?: string) => {
  if (typeof value !== "number") return "-";
  const code = (currency || "INR").toUpperCase();
  const isInr = code === "INR";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    ...(isInr ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}),
  }).format(value);
};

export function formatShippingAddress(address?: OrderAddress): string {
  if (!address) return "";
  const parts = [
    address.address_1,
    address.address_2,
    address.city,
    address.province,
    address.postal_code,
    address.country_code?.toUpperCase(),
  ].filter(Boolean);
  return parts.join(", ");
}

export function getGoogleMapsUrl(address?: OrderAddress): string {
  const query = formatShippingAddress(address);
  if (!query) return "https://maps.google.com";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function getOrderDisplayLabel(order?: OrderDetail | null, orderNumber?: number | null) {
  if (orderNumber != null) return `#${orderNumber}`;
  if (order?.display_id != null) return `#${order.display_id}`;
  if (order?.id) return `#${order.id.slice(-6)}`;
  return "#—";
}

export function getPaymentMethodLabel(order?: OrderDetail | null): string {
  const meta = (order?.metadata || {}) as Record<string, unknown>;
  const method = typeof meta.payment_method === "string" ? meta.payment_method.toLowerCase() : "";
  const payment = (order?.payment_status || "").toLowerCase();
  const paid = payment === "captured" || payment === "paid" || meta.razorpay_payment_status === "captured";

  if (method === "cod") return paid ? "Cash on Delivery" : "Cash on Delivery (Pending)";
  if (method === "upi") return paid ? "UPI - Paid" : "UPI - Pending";
  if (method === "card") return paid ? "Card - Paid" : "Card - Pending";
  if (paid) return "Paid online";
  return order?.payment_status || "Pending";
}

function firstVendorWorkflow(meta: Record<string, unknown>) {
  const raw = meta.vendor_order_workflows;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const first = Object.values(raw as Record<string, Record<string, unknown>>)[0];
  return first && typeof first === "object" ? first : null;
}

export function getShiprocketAwb(order?: OrderDetail | null): string | null {
  const meta = (order?.metadata || {}) as Record<string, unknown>;
  if (typeof meta.shiprocket_awb === "string" && meta.shiprocket_awb) {
    return meta.shiprocket_awb;
  }
  const wf = firstVendorWorkflow(meta);
  const awb = wf?.shiprocket_awb || wf?.tracking_number;
  return typeof awb === "string" && awb ? awb : null;
}

const CUSTOMER_STATUS_RANK: Record<string, number> = {
  cancelled: 0,
  not_shipped: 1,
  created: 2,
  awb_assigned: 3,
  label_generated: 4,
  manifested: 5,
  ready_to_ship: 6,
  pickup_scheduled: 7,
  pickup_initiated: 8,
  picked_up: 9,
  shipped: 10,
  in_transit: 11,
  ndr: 12,
  out_for_delivery: 13,
  rto_initiated: 14,
  rto_in_transit: 15,
  rto_delivered: 16,
  delivered: 20,
  cash_collected: 21,
};

function vendorWorkflowStatuses(meta: Record<string, unknown>): string[] {
  const raw = meta.vendor_order_workflows;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.values(raw as Record<string, Record<string, unknown>>)
    .map((workflow) =>
      typeof workflow?.shiprocket_status === "string"
        ? workflow.shiprocket_status.toLowerCase()
        : ""
    )
    .filter(Boolean);
}

export function getShiprocketStatus(
  order?: { metadata?: Record<string, unknown> | null } | null
): string {
  const meta = (order?.metadata || {}) as Record<string, unknown>;
  const workflowStatuses = vendorWorkflowStatuses(meta);
  if (workflowStatuses.length) {
    const active = workflowStatuses.filter((status) => status !== "cancelled");
    const pool = active.length ? active : workflowStatuses;
    if (pool.every((status) => status === "delivered" || status === "cash_collected")) {
      return "delivered";
    }
    return pool.reduce((best, status) =>
      (CUSTOMER_STATUS_RANK[status] ?? 2) < (CUSTOMER_STATUS_RANK[best] ?? 2) ? status : best
    );
  }
  return typeof meta.shiprocket_status === "string" ? meta.shiprocket_status.toLowerCase() : "";
}

/** Delivery partner label for Easy Ship (ITL / Shiprocket). */
export function getEasyShipPartnerLabel(order?: OrderDetail | null): string {
  const meta = (order?.metadata || {}) as Record<string, unknown>;
  const wf = firstVendorWorkflow(meta);
  const provider = String(
    wf?.shipping_provider || meta.shipping_provider || ""
  ).toLowerCase();
  if (provider === "itl") return "ITL";
  if (provider === "shiprocket") return "Shiprocket";
  // Prefer courier partner name when present
  const courier =
    (typeof wf?.easy_courier_partner === "string" && wf.easy_courier_partner) ||
    null;
  if (courier) return courier;
  // Default to ITL for new Easy Ship stack when provider unset but AWB looks dummy/ITL
  const awb = getShiprocketAwb(order) || "";
  if (/^ITL-/i.test(awb)) return "ITL";
  return awb ? "Shiprocket" : "ITL";
}

export function buildOrderHref(orderId: string, displayId?: number | null) {
  const base = `/account/orders/${encodeURIComponent(orderId)}`;
  if (displayId != null) return `${base}?orderNo=${displayId}`;
  return base;
}

export function buildOrderItemProductHref(item?: OrderItem): string | null {
  const productId = item?.product_id?.trim();
  const handle = item?.product_handle?.trim();
  const id = productId && /^prod_[a-z0-9_-]+$/i.test(productId) ? productId : null;
  const key = id ?? (handle && /^[\p{L}\p{N}_-]+[\p{L}\p{N}_&. -]*$/u.test(handle) ? handle : null);
  if (!key) return null;
  return `/productDetail/${encodeURIComponent(key)}`;
}

export function buildOrderItemReviewHref(item?: OrderItem): string | null {
  const href = buildOrderItemProductHref(item);
  return href ? `${href}?tab=reviews#write-review` : null;
}

export function buildTrackHref(orderId: string, displayId?: number | null) {
  const base = `/account/orders/${encodeURIComponent(orderId)}/track`;
  if (displayId != null) return `${base}?orderNo=${displayId}`;
  return base;
}

export function isPaymentPending(order?: OrderDetail | null): boolean {
  const meta = (order?.metadata || {}) as Record<string, unknown>;
  const payment = (order?.payment_status || "").toLowerCase();
  const paid =
    payment === "captured" ||
    payment === "paid" ||
    meta.razorpay_payment_status === "captured";
  if (paid) return false;
  const method = typeof meta.payment_method === "string" ? meta.payment_method.toLowerCase() : "";
  if (method === "cod" || payment === "cod") return true;
  return ["not_paid", "awaiting", "requires_action", "pending"].includes(payment);
}

export function getPaymentMethodDisplayName(order?: OrderDetail | null): string {
  return getPaymentMethodLabel(order).replace(/\s*\(Pending\)\s*$/i, "").trim();
}

export type OrderLineItemForCart = {
  variant_id: string;
  quantity: number;
};

export function resolveOrderLineItemsForCart(order?: OrderDetail | null): OrderLineItemForCart[] {
  if (!order) return [];

  const fromItems = (order.items || [])
    .filter((item) => item.variant_id)
    .map((item) => ({
      variant_id: item.variant_id as string,
      quantity: Math.max(1, item.quantity || 1),
    }));

  if (fromItems.length) return fromItems;

  const meta = (order.metadata || {}) as Record<string, unknown>;
  const lineItems = meta.line_items;
  if (Array.isArray(lineItems)) {
    const parsed: OrderLineItemForCart[] = [];
    for (const entry of lineItems) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      if (typeof record.variant_id === "string" && record.variant_id) {
        parsed.push({
          variant_id: record.variant_id,
          quantity: Math.max(1, typeof record.quantity === "number" ? record.quantity : 1),
        });
      }
    }
    if (parsed.length) return parsed;
  }

  const metaVariants = meta.variant_ids;
  if (Array.isArray(metaVariants)) {
    return metaVariants
      .filter((id): id is string => typeof id === "string" && Boolean(id))
      .map((variant_id) => ({ variant_id, quantity: 1 }));
  }

  if (typeof meta.variant_id === "string" && meta.variant_id) {
    return [{ variant_id: meta.variant_id, quantity: 1 }];
  }

  return [];
}
