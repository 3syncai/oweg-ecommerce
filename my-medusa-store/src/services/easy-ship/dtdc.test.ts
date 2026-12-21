import { test } from "node:test"
import assert from "node:assert/strict"
import { DtdcProvider } from "./dtdc"

test("DTDC forwards and reverses use consignments and reject unconfirmed responses", async () => {
  const saved = { ...process.env }
  const originalFetch = global.fetch
  process.env.DTDC_API_KEY = "test-key"
  process.env.DTDC_CUSTOMER_CODE = "test-customer"
  process.env.DTDC_BASE_URL = "https://demodashboardapi.shipsy.in"
  process.env.DTDC_BOOKING_ENABLED = "true"
  const origin = { name: "Vendor", phone: "9876543210", address: "Origin street", city: "Delhi", state: "Delhi", pin_code: "110001" }
  const payload = { order_id: "order-1", pickup_address: origin, billing_customer_name: "Customer", billing_phone: "9876543211", billing_address: "Destination street", billing_city: "Mumbai", billing_state: "Maharashtra", billing_pincode: "400001", length: 10, breadth: 10, height: 10, weight: 1, sub_total: 100, order_items: [{ name: "Item", units: 1, selling_price: 100 }], payment_method: "Prepaid" }
  let body: any
  try {
    global.fetch = (async (url: any, init: any) => {
      assert.equal(String(url), "https://demodashboardapi.shipsy.in/api/customer/integration/consignment/softdata")
      assert.equal(init.headers["api-key"], "test-key")
      body = JSON.parse(init.body)
      return new Response(JSON.stringify({ data: [{ success: true, reference_number: "AWB123" }] }), { status: 200 })
    }) as typeof fetch
    const provider = new DtdcProvider()
    assert.equal((await provider.createForwardShipment(payload)).awb, "AWB123")
    assert.equal(body.consignments[0].origin_details.pincode, "110001")
    assert.equal(body.consignments[0].destination_details.pincode, "400001")
    await provider.createReversePickup({ ...payload, pickup_customer_name: "Customer", pickup_phone: "9876543211", pickup_address: "Destination street", pickup_city: "Mumbai", pickup_state: "Maharashtra", pickup_pincode: "400001", shipping_customer_name: "Vendor", shipping_phone: "9876543210", shipping_address: "Origin street", shipping_city: "Delhi", shipping_state: "Delhi", shipping_pincode: "110001" })
    assert.equal(body.consignments[0].consignment_type, "reverse")
    global.fetch = (async () => new Response(JSON.stringify({ data: [{ success: false, reason: "rejected" }] }), { status: 200 })) as typeof fetch
    await assert.rejects(() => provider.createForwardShipment(payload), /rejected/)
    global.fetch = (async () => new Response(JSON.stringify({ data: [{ reference_number: "AWB123" }] }), { status: 200 })) as typeof fetch
    await assert.rejects(() => provider.createForwardShipment(payload), /shipment rejected/)
    global.fetch = (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch
    await assert.rejects(() => provider.cancelOrders(["AWB123"]), /not confirmed/)
    process.env.DTDC_BOOKING_ENABLED = "false"
    await assert.rejects(() => provider.createForwardShipment(payload), /disabled/)
  } finally {
    global.fetch = originalFetch
    for (const key of ["DTDC_API_KEY", "DTDC_CUSTOMER_CODE", "DTDC_BASE_URL", "DTDC_BOOKING_ENABLED"]) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})
