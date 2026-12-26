import { test } from "node:test"
import assert from "node:assert/strict"
import { ItlProvider } from "../../services/easy-ship/itl"
import { extractTrackingEvents } from "../vendor-order-workflow"
import { getEasyShipProvider, resetEasyShipProviderCache } from "../../services/easy-ship"
import { syncVendorShipmentTracking } from "../vendor-shipment-tracking-sync"

test("ITL scan_details become location and remark checkpoints", async () => {
  const provider = new ItlProvider() as any
  provider.postJson = async () => ({ data: { AWB123: { current_status: "In Transit", logistic: "Shadowfax", scan_details: [
    { status: "picked up", status_date_time: "2026-12-21 17:51:12", status_location: "Mumbai", status_remark: "Received at hub" },
    { status: "In Transit", status_date_time: "2026-12-22 12:00:00", status_location: "Patna", status_remark: "In transit" },
  ] } } })
  const payload = await provider.trackByAwb("AWB123")
  const events = extractTrackingEvents(payload)
  assert.equal(events.length, 2)
  assert.deepEqual(events[1], { date: "2026-12-21 17:51:12", status: "picked up", location: "Mumbai", activity: "Received at hub" })
  assert.equal(events[0].location, "Patna")
  assert.equal(provider.trackingUrlForAwb("AWB123"), "https://ithinklogistics.co.in/postship/tracking/AWB123")
})

test("successful sync stores events by AWB; carrier failure keeps last known history", async () => {
  process.env.ITL_MODE = "live"
  process.env.EASY_SHIP_PROVIDER = "itl"
  process.env.INTERAKT_ENABLED = "false"
  process.env.ORDER_EMAIL_ENABLED = "false"
  resetEasyShipProviderCache()
  const provider = getEasyShipProvider()
  const original = provider.trackByAwb
  const workflow = { shipping_method: "easy", shipping_provider: "itl", shiprocket_awb: "AWB123", stage: "to_dispatch", shiprocket_status: "created" }
  const order: any = { id: "order_test", metadata: { vendor_order_workflows: { vendor_a: workflow } }, fulfillments: [] }
  const scope = { resolve: () => ({ updateOrders: async (_: string, update: any) => { order.metadata = update.metadata } }) }
  try {
    provider.trackByAwb = async () => ({ current_status: "In Transit", tracking_data: { shipment_track_activities: [{ status: "moving", location: "Patna", date: "2026-12-22 12:00:00" }] } })
    await syncVendorShipmentTracking({ container: scope as any, order, vendorId: "vendor_a", vendorProductIds: [], ensureShippedOnMovement: false })
    let saved = order.metadata.vendor_order_workflows.vendor_a
    assert.equal(saved.tracking_events_awb, "AWB123")
    assert.equal(saved.tracking_events[0].location, "Patna")
    provider.trackByAwb = async () => { throw new Error("unavailable") }
    await syncVendorShipmentTracking({ container: scope as any, order, vendorId: "vendor_a", vendorProductIds: [], ensureShippedOnMovement: false })
    saved = order.metadata.vendor_order_workflows.vendor_a
    assert.equal(saved.tracking_events[0].location, "Patna")
  } finally { provider.trackByAwb = original; resetEasyShipProviderCache() }
})
