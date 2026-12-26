import { test } from "node:test";
import assert from "node:assert/strict";
import { getCustomerShipments, shipmentTrackingUrl, sortShipmentEvents, formatShipmentEventDate, shipmentMilestoneTime } from "./order-shipment-tracking.ts";

test("ITL links embed the exact AWB instead of a generic search page", () => {
  assert.equal(shipmentTrackingUrl("itl", "ABC 123", "https://www.ithinklogistics.com/track"), "https://ithinklogistics.co.in/postship/tracking/ABC%20123");
  assert.equal(shipmentTrackingUrl("unknown", "ABC123", "https://example.com/track"), null);
  assert.equal(shipmentTrackingUrl("unknown", "ABC123", "javascript:alert(ABC123)"), null);
  assert.equal(shipmentTrackingUrl("shadowfax", "ABC123", "https://shadowfax.in/track-order/ABC123"), null);
});

test("separate shipments retain their own scans and never display scans for an old AWB", () => {
  const order = { id: "order_test", metadata: { vendor_order_workflows: {
    first: { shipping_provider: "itl", shiprocket_awb: "A1", tracking_events_awb: "A1", tracking_events: [{ status: "In transit", location: "Patna", date: "2026-12-22 10:00:00" }] },
    second: { shipping_provider: "shiprocket", shiprocket_awb: "B2", tracking_events_awb: "OLD", tracking_events: [{ status: "Old shipment" }] },
  } } };
  const shipments = getCustomerShipments(order);
  assert.equal(shipments.length, 2);
  assert.equal(shipments[0].events[0].location, "Patna");
  assert.deepEqual(shipments[1].events, []);
  assert.equal(shipments[1].trackingUrl, "https://shiprocket.co/tracking/B2");
});

test("events are displayed latest first and Indian scan time is formatted", () => {
  const base = { status: "moving", location: null, activity: null };
  const events = sortShipmentEvents([{ ...base, date: "2026-12-21 17:51:12" }, { ...base, date: "2026-12-26 11:45:06" }]);
  assert.equal(events[0].date, "2026-12-26 11:45:06");
  assert.match(formatShipmentEventDate(events[0].date) || "", /11:45/);
});


test("shipment milestone uses actual courier scan time, not order edit time", () => {
  const shipments = getCustomerShipments({ id: "order_test", metadata: { vendor_order_workflows: {
    vendor: { shipping_provider: "itl", shiprocket_awb: "A1", tracking_events_awb: "A1", tracking_events: [
      { status: "In Transit", date: "2026-12-26 11:45:06" },
      { status: "picked up", date: "2026-12-21 17:51:12" },
    ] },
  } } });
  assert.equal(shipmentMilestoneTime(shipments, "shipped"), "2026-12-21T12:21:12.000Z");
  assert.equal(shipmentMilestoneTime(shipments, "out_for_delivery"), undefined);
});
