import type { OrderDetail } from "./order-types";

export type ShipmentEvent = {
  date: string | null;
  status: string | null;
  location: string | null;
  activity: string | null;
};

export type CustomerShipment = {
  key: string;
  awb: string;
  courier: string | null;
  trackingUrl: string | null;
  events: ShipmentEvent[];
};

function value(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

/** Prefer known carrier deep links; never expose untrusted protocols or generic search pages. */
export function shipmentTrackingUrl(provider: string, awb: string, storedUrl?: string): string | null {
  if (!awb) return null;
  const id = encodeURIComponent(awb);
  switch (provider.trim().toLowerCase()) {
    case "itl": return `https://ithinklogistics.co.in/postship/tracking/${id}`;
    case "shiprocket": return `https://shiprocket.co/tracking/${id}`;
    case "ekart": return `https://app.elite.ekartlogistics.in/track/${id}`;
    case "xpressbees": return `https://www.xpressbees.com/track?isawb=Yes&track=${id}`;
    case "velocity": return `https://www.velocityshipping.in/track/${id}`;
    // Shadowfax's former /track-order/{awb} endpoint returns 404. A shipment
    // can still show its scans here; only use a working provider-supplied link.
    case "shadowfax": {
      try {
        const url = new URL(storedUrl || "");
        if (url.protocol === "https:" && !url.username && !url.password &&
            !/shadowfax\.in\/track-order\//i.test(url.href) &&
            decodeURIComponent(url.href).toLowerCase().includes(awb.toLowerCase())) return url.href;
      } catch { /* No verified deep link available. */ }
      return null;
    }
  }
  if (!storedUrl) return null;
  try {
    const url = new URL(storedUrl);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const decoded = decodeURIComponent(url.href).toLowerCase();
    return decoded.includes(awb.toLowerCase()) ? url.href : null;
  } catch {
    return null;
  }
}

export function getCustomerShipments(order?: OrderDetail | null): CustomerShipment[] {
  const metadata = order?.metadata || {};
  const raw = metadata.vendor_order_workflows;
  const workflows = raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.entries(raw as Record<string, unknown>)
    : [];
  const shipments: CustomerShipment[] = [];
  const seen = new Set<string>();
  for (const [key, input] of workflows) {
    if (!input || typeof input !== "object" || Array.isArray(input)) continue;
    const workflow = input as Record<string, unknown>;
    const awb = value(workflow.shiprocket_awb) || value(workflow.tracking_number) || value(workflow.self_awb);
    if (!awb || seen.has(awb)) continue;
    seen.add(awb);
    const provider = value(workflow.shipping_provider) || (value(workflow.self_tracking_source) === "shiprocket" ? "shiprocket" : "");
    const courier = value(workflow.easy_courier_partner) || value(workflow.self_courier_partner) || provider;
    const rawEvents = value(workflow.tracking_events_awb) === awb && Array.isArray(workflow.tracking_events)
      ? workflow.tracking_events : [];
    const events = rawEvents.flatMap((event): ShipmentEvent[] => {
      if (!event || typeof event !== "object" || Array.isArray(event)) return [];
      const row = event as Record<string, unknown>;
      const normalized = { date: value(row.date) || null, status: value(row.status) || null,
        location: value(row.location) || null, activity: value(row.activity) || null };
      return normalized.status || normalized.location || normalized.activity ? [normalized] : [];
    });
    shipments.push({ key, awb, courier: courier || null,
      trackingUrl: shipmentTrackingUrl(provider, awb, value(workflow.tracking_url)), events });
  }
  if (!shipments.length) {
    const awb = value(metadata.shiprocket_awb) || value(metadata.tracking_number);
    if (awb) shipments.push({ key: "order", awb, courier: null,
      trackingUrl: shipmentTrackingUrl(value(metadata.shipping_provider), awb, value(metadata.tracking_url)), events: [] });
  }
  return shipments;
}

export function formatShipmentEventDate(input: string | null): string | null {
  if (!input) return null;
  // ITL's timezone-less scan timestamps are local Indian time.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input)
    ? `${input.replace(" ", "T")}+05:30` : input;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return input;
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

export function sortShipmentEvents(events: ShipmentEvent[]): ShipmentEvent[] {
  return events.map((event, index) => {
    const input = event.date || "";
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input)
      ? `${input.replace(" ", "T")}+05:30` : input;
    const time = Date.parse(iso);
    return { event, index, time: Number.isNaN(time) ? null : time };
  }).sort((a, b) => a.time == null ? (b.time == null ? a.index - b.index : 1)
    : b.time == null ? -1 : b.time - a.time || a.index - b.index).map(({ event }) => event);
}

/** Use courier scan times for milestones rather than the order's last edit time. */
export function shipmentMilestoneTime(shipments: CustomerShipment[], stage: "shipped" | "out_for_delivery"): string | undefined {
  const match = stage === "shipped"
    ? /picked[\s_-]*up|in[\s_-]*transit|shipped|dispatch|out[\s_-]*for[\s_-]*delivery|delivered/i
    : /out[\s_-]*for[\s_-]*delivery/i;
  const dates = shipments.flatMap((shipment) => shipment.events)
    .filter((event) => match.test(`${event.status || ""} ${event.activity || ""}`))
    .map((event) => {
      const input = event.date || "";
      const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input)
        ? `${input.replace(" ", "T")}+05:30` : input;
      return Date.parse(normalized);
    }).filter(Number.isFinite);
  return dates.length ? new Date(Math.min(...dates)).toISOString() : undefined;
}
