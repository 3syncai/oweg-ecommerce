import { test } from "node:test"
import assert from "node:assert/strict"

test("return booking uses the selected provider and quoted package; an AWB error does not repeat creation", async () => {
  const easyPath = require.resolve("../../services/easy-ship")
  const pickupPath = require.resolve("../vendor-shiprocket-pickup")
  const syncPath = require.resolve("../../services/sync-order-return-metadata")
  const easy = require(easyPath), pickup = require(pickupPath), sync = require(syncPath)
  let selectedProvider = "", payload: any, creations = 0
  const provider = {
    name: "shiprocket", displayName: "Shiprocket",
    createReversePickup: async (input: any) => { payload = input; creations++; return { order_id: 123, shipment_id: 456, awb: null } },
    assignAwb: async (_id: any, courier: number) => { assert.equal(courier, 9); throw new Error("assign failed") },
    trackingUrlForAwb: (awb: string) => `https://example.test/${awb}`,
  }
  require.cache[easyPath]!.exports = { ...easy, getEasyShipProvider: (name: string) => { selectedProvider = name; return provider } }
  require.cache[pickupPath]!.exports = { ...pickup, retrieveVendorOrThrow: async () => ({}), buildVendorPickupAddress: () => ({ name: "Shop", address: "Road", city: "Delhi", state: "Delhi", country: "India", pin_code: "110001", phone: "9999999999", email: "v@example.test" }) }
  require.cache[syncPath]!.exports = { ...sync, syncOrderReturnMetadata: async () => undefined }
  const request: any = { id: "return_test", order_id: "order_test", status: "approved", metadata: {} }
  const returns = {
    listReturnRequests: async () => [request],
    listReturnRequestItems: async () => [{ order_item_id: "item", quantity: 1 }],
    updateReturnRequests: async (update: any) => Object.assign(request, update),
    markPickupInitiated: async () => { request.pickup_initiated_at = new Date() },
  }
  const order = { metadata: { vendor_order_workflows: { vendor: { shipping_method: "easy" } } }, email: "c@example.test", items: [{ id: "item", product_id: "prod", title: "Item", unit_price: 100 }], shipping_address: { first_name: "Customer", address_1: "Road", city: "Delhi", province: "Delhi", postal_code: "110001", phone: "9999999999" } }
  const req: any = { scope: { resolve: (key: string) => key === "returns" ? returns : { retrieveOrder: async () => order } } }
  try {
    const { initiateEasyShipReversePickup } = require("../vendor-return-shiprocket")
    const args = { req, returnRequestId: request.id, vendorId: "vendor", providerName: "shiprocket", packageOverride: { weight: 1.5, length: 10, breadth: 11, height: 12 }, courierOverride: { courier_id: 9, courier_name: "Courier", courier_rate: 75 }, bookedBy: "admin" }
    await initiateEasyShipReversePickup(args)
    assert.equal(selectedProvider, "shiprocket")
    assert.equal(payload.weight, 1.5)
    assert.equal(payload.breadth, 11)
    assert.equal(request.metadata.reverse_shipping_provider, "shiprocket")
    assert.equal(request.metadata.reverse_assign_warning, "assign failed")
    await initiateEasyShipReversePickup(args)
    assert.equal(creations, 1)
  } finally {
    require.cache[easyPath]!.exports = easy
    require.cache[pickupPath]!.exports = pickup
    require.cache[syncPath]!.exports = sync
  }
})
