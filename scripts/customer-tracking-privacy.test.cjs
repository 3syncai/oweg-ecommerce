const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("customer courier details are hidden behind a flag, not deleted", () => {
  const flag = read("src/lib/customer-tracking-privacy.ts");
  assert.match(flag, /SHOW_CUSTOMER_COURIER_DETAILS\s*=\s*false/);

  const track = read("src/components/orders/TrackOrderContent.tsx");
  assert.match(track, /SHOW_CUSTOMER_COURIER_DETAILS/);
  assert.match(track, /Tracking ID/);
  assert.match(track, /Track on courier website/);
  assert.match(track, /shipment\.awb/);
  assert.match(track, /shipment\.courier/);
});

test("track order page still loads shipment tracking updates", () => {
  const track = read("src/components/orders/TrackOrderContent.tsx");
  assert.match(track, /getCustomerShipments/);
  assert.match(track, /ShipmentUpdates/);
  assert.match(track, /OrderVerticalTimeline/);
  assert.match(track, /shipmentMilestoneTime/);
});

test("order details hide the AWB on screen but keep View tracking", () => {
  const source = read("src/components/orders/OrderDetailContent.tsx");
  assert.match(source, /SHOW_CUSTOMER_COURIER_DETAILS/);
  assert.match(source, /getShiprocketAwb/);
  assert.match(source, /Tracking reference/);
  assert.match(source, /View tracking/);
  assert.match(source, /cardActions\?\.showTrack/);
});

test("shipment updates keep scan events and hide courier name and AWB by flag", () => {
  const source = read("src/components/orders/ShipmentUpdates.tsx");
  assert.match(source, /SHOW_CUSTOMER_COURIER_DETAILS/);
  assert.match(source, /shipment\.awb/);
  assert.match(source, /shipment\.courier/);
  assert.match(source, /sortShipmentEvents/);
  assert.match(source, /event\.activity/);
});

test("customer order fetch still refreshes tracking in the background", () => {
  const source = read("src/app/api/medusa/orders/[id]/route.ts");
  assert.match(source, /refresh-tracking/);
});
