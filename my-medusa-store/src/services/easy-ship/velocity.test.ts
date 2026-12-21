import { test } from "node:test"
import assert from "node:assert/strict"
import { VelocityProvider } from "./velocity"

test("Velocity rates, bookings, tracking and asynchronous cancellation follow the API contract", async () => {
  const oldToken = process.env.VELOCITY_API_TOKEN, oldMap = process.env.VELOCITY_WAREHOUSE_MAP
  const originalFetch = global.fetch
  process.env.VELOCITY_API_TOKEN = "test-token"
  process.env.VELOCITY_WAREHOUSE_MAP = JSON.stringify({ "vendor-pickup": "WH123" })
  const calls: Array<{ url: string; body: any }> = []
  try {
    global.fetch = (async (url: any, init: any) => {
      assert.equal(init.headers.authorization, "Bearer test-token")
      const body = JSON.parse(init.body)
      calls.push({ url: String(url), body })
      let data: any
      if (String(url).endsWith("/rates")) data = { status: "SUCCESS", result: { serviceable_couriers: [{ carrier_id: "CAR1", carrier_name: "Courier", status: "active", charges: { total_forward_charges: 100, total_return_charges: 75 }, platform_fee: 5 }] } }
      else if (String(url).endsWith("/order-tracking")) data = { result: { AWB1: { tracking_data: { shipment_status: "delivered", shipment_track: [{ current_status: "in transit" }] } } } }
      else if (String(url).endsWith("/cancel-order")) data = { message: "Bulk Shipment cancellation is in progress. Please wait for some time." }
      else data = { status: 1, payload: { order_id: "ORD1", shipment_id: "SHI1", awb_code: "AWB1" } }
      return new Response(JSON.stringify(data), { status: 200 })
    }) as typeof fetch
    const provider = new VelocityProvider()
    const quote = await provider.listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001", weight: 0.5, length: 10, breadth: 12, height: 5, cod: true, declared_value: 500 })
    assert.equal(calls[0].body.dead_weight, 500)
    assert.equal(calls[0].body.shipment_value, 500)
    assert.equal(quote.couriers[0].rate, 105)
    assert.equal(quote.couriers[0].courier_carrier, "CAR1")
    await provider.listCouriers({ pickup_postcode: "110001", delivery_postcode: "400001", weight: 1, length: 10, breadth: 10, height: 10, is_return: true })
    assert.equal(calls[1].body.journey_type, "return")
    assert.equal(calls[1].body.qc_applicable, false)
    const pickup = await provider.ensurePickup({ pickup_location: "vendor-pickup", name: "V", phone: "123", email: "v@x", address: "A", city: "C", state: "S", country: "India", pin_code: "400001" })
    assert.equal(pickup.pickup_location, "VELWH:WH123")
    const base = { order_id: "order1", order_date: "2026-01-01", pickup_location: pickup.pickup_location, courier_carrier: "CAR1", weight: 1, length: 10, breadth: 10, height: 10, payment_method: "Prepaid" }
    assert.equal((await provider.createForwardShipment(base)).awb, "AWB1")
    assert.equal(calls.at(-1)!.body.warehouse_id, "WH123")
    assert.equal(calls.at(-1)!.body.carrier_id, "CAR1")
    await provider.createReversePickup({ ...base, pickup_address: "Customer address" })
    assert.equal(calls.at(-1)!.body.pickup_address, "Customer address")
    assert.match(calls.at(-1)!.url, /v2\/reverse-order-orchestration$/)
    assert.equal((await provider.trackByAwb("AWB1")).current_status, "delivered")
    assert.equal((await provider.cancelOrders(["AWB1"])).pending, true)
    await assert.rejects(() => provider.ensurePickup({ ...({ pickup_location: "unmapped" } as any) }), /No Velocity warehouse mapped/)
  } finally {
    global.fetch = originalFetch
    if (oldToken === undefined) delete process.env.VELOCITY_API_TOKEN; else process.env.VELOCITY_API_TOKEN = oldToken
    if (oldMap === undefined) delete process.env.VELOCITY_WAREHOUSE_MAP; else process.env.VELOCITY_WAREHOUSE_MAP = oldMap
  }
})
