import assert from "node:assert/strict"
import test from "node:test"
import { customerFacingShipment, withCustomerShipmentMirror } from "./vendor-order-workflow"

test("customer status follows the vendor courier status when root status is stale", () => {
  const snapshot = customerFacingShipment({
    shiprocket_status: "awb_assigned",
    vendor_order_workflows: {
      vend_1: {
        shipping_method: "easy",
        shipping_provider: "ekart",
        shiprocket_awb: "EK123",
        shiprocket_status: "out_for_delivery",
      },
    },
  })
  assert.equal(snapshot?.status, "out_for_delivery")
  assert.equal(snapshot?.awb, "EK123")
})

test("multi-vendor customer status waits for the slower parcel", () => {
  const snapshot = customerFacingShipment({
    vendor_order_workflows: {
      vend_a: {
        shipping_method: "easy",
        shiprocket_status: "delivered",
        shiprocket_delivered_at: "2026-12-24T10:00:00.000Z",
      },
      vend_b: {
        shipping_method: "easy",
        shiprocket_status: "in_transit",
      },
    },
  })
  assert.equal(snapshot?.status, "in_transit")
  assert.equal(snapshot?.delivered_at, null)
})

test("root metadata is mirrored for customer and admin readers", () => {
  const metadata = withCustomerShipmentMirror({
    vendor_order_workflows: {
      vend_1: {
        shipping_method: "easy",
        shiprocket_awb: "XB1",
        shiprocket_status: "picked_up",
      },
    },
  })
  assert.equal(metadata.shiprocket_status, "picked_up")
  assert.equal(metadata.shiprocket_awb, "XB1")
})
