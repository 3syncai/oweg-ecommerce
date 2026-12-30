"use client";

import { useEffect } from "react";
import { extractCartItems, type CartApiPayload } from "@/lib/cart-helpers";
import { checkoutConfirmationState, type ConfirmationSnapshot } from "@/lib/checkout-confirmation";
import { publicCatalogSku } from "@/lib/catalog-sku";

const pixelId = "1025786202119463";
// The Meta feed uses public SKUs, with these exceptions verified against the
// product URLs (including variant offers) in OWEG Products Catalogue.
const feedIds = new Map([
  ["0008", "8"],
  ["01", "1"],
  ["02", "2"],
  ["03", "3"],
  ["08", "8_0"],
  ["09", "9"],
  ["4324_100PC_DOMINOES_BRICKS", "4324_100pc_Dominoes_Bricks"],
  ["1278_12STAR_STRING_LIGHT_LOOSE", "1278_12Star_String_Light_Loose"],
  ["3390_LED_BALLS_MULTI_COLOR", "3390_LED_Balls_Multi_Color"],
  ["6430_1PC_TEALIGHT", "6430_1pc_Tealight"],
  ["4427_30PC_INT_BALANCING_MICKEY_ATP59", "4427_30pc_INT_Balancing_Mickey_ATP59"],
  ["4419_30PC_INT_PUSHBACK_SMILEY_ATP224", "4419_30pc_INT_Pushback_Smiley_ATP224"],
  ["17594_PLASTIC_FINGER_SLUG_TOY", "17594_Plastic_Finger_Slug_Toy"],
  ["4083_4L_JEWELLERY_BOX_WITH_MIRROR", "4083_4L_Jewellery_Box_With_Mirror"],
  ["8837_CUTE_KEYCHAIN_WITH_CARD", "8837_Cute_Keychain_With_Card"],
]);

type Pixel = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: Pixel;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: Pixel;
    _fbq?: Pixel;
  }
}

type Line = {
  product?: { id?: string; metadata?: Record<string, unknown> } | null;
  variant_id?: string;
  variant_sku?: string;
  quantity: number;
  unit_price?: number;
  total?: number;
  variant?: {
    id?: string;
    sku?: string;
    product?: { id?: string; metadata?: Record<string, unknown> } | null;
  } | null;
};

function catalogueId(line: Line) {
  const metadata = line.product?.metadata ?? line.variant?.product?.metadata;
  const sku = publicCatalogSku(line.variant_sku || line.variant?.sku, metadata);
  return sku && (feedIds.get(sku) ?? sku);
}

let initialized = false;
function getPixel() {
  if (!window.fbq) {
    const queue: Pixel = (...args: unknown[]) => {
      if (queue.callMethod) queue.callMethod(...args);
      else queue.queue.push(args);
    };
    queue.queue = [];
    queue.loaded = true;
    queue.version = "2.0";
    queue.push = queue;
    window.fbq = window._fbq = queue;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }
  if (!initialized) {
    window.fbq("init", pixelId);
    initialized = true;
  }
  return window.fbq;
}

type EventName = "ViewContent" | "AddToCart" | "InitiateCheckout" | "Purchase";
const sentPurchases = new Set<string>();
let pageViewSent = false;

export function trackMetaEvent(event: EventName, lines: Line[], total?: number, orderId?: string) {
  if (typeof window === "undefined" || !lines.length) return;
  if (!["oweg.in", "www.oweg.in"].includes(window.location.hostname)) return;
  try {
    const contents = [];
    let subtotal = 0;
    let num_items = 0;
    for (const line of lines) {
      const id = catalogueId(line);
      const quantity = Number(line.quantity);
      const price = line.unit_price ?? (line.total === undefined ? undefined : line.total / quantity);
      if (typeof id !== "string" || !id.trim() || !Number.isSafeInteger(quantity) || quantity < 1 ||
          price === undefined || !Number.isFinite(price) || price < 0) return;
      contents.push({ id: id.trim(), quantity, item_price: price });
      subtotal += quantity * price;
      num_items += quantity;
    }
    const value = total ?? subtotal;
    if (!Number.isFinite(value) || value < 0) return;
    const parameters = {
      content_type: "product",
      content_ids: [...new Set(contents.map(item => item.id))],
      contents,
      num_items,
      currency: "INR",
      value: Math.round(value * 100) / 100,
    };
    if (event !== "Purchase") {
      getPixel()("trackSingle", pixelId, event, parameters);
      return;
    }
    if (!orderId || sentPurchases.has(orderId)) return;
    const key = `oweg-meta-purchase:${orderId}`;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      // The in-memory guard and eventID still work when storage is blocked.
    }
    getPixel()("trackSingle", pixelId, event, parameters, { eventID: orderId });
    sentPurchases.add(orderId);
    try {
      localStorage.setItem(key, "sent");
    } catch {
      // Tracking must never interfere with the receipt.
    }
  } catch {
    // Browser privacy settings and third-party scripts must never interrupt shopping.
  }
}

export function trackCartAddition(data: CartApiPayload, requestedVariant: string, quantity: number) {
  const variantId = data.addedVariantId ?? requestedVariant;
  const line = (extractCartItems(data) as Line[]).find(item =>
    (item.variant_id || item.variant?.id) === variantId
  );
  if (line) trackMetaEvent("AddToCart", [{ ...line, quantity }]);
}

export function trackPurchase(order: ConfirmationSnapshot & { items?: Line[] }, total?: number) {
  if (total === undefined || !checkoutConfirmationState(order).complete) return;
  trackMetaEvent("Purchase", order.items ?? [], total, order.id);
}

export default function MetaPixel() {
  useEffect(() => {
    if (pageViewSent) return;
    pageViewSent = true;
    getPixel()("trackSingle", pixelId, "PageView");
  }, []);
  return null;
}
