import assert from "node:assert/strict"
import test from "node:test"
import { VelocityProvider } from "./velocity"
import { requestJson } from "./provider-http"

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  return run().finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

function mockFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; body: any; auth?: string }> = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({
      url,
      body: init.body ? JSON.parse(String(init.body)) : null,
      auth: headers.get("authorization") || undefined,
    })
    return handler(url, init)
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

const shipment = {
  order_id: "OWEG1306",
  payment_method: "COD",
  sub_total: 6898,
  courier_service: "CARZB0CTTMHJD",
  courier_name: "Amazon Standard 5KG",
  pickup_location: "WHTEST1",
  weight: 3.5,
  length: 24,
  breadth: 29.2,
  height: 37,
  pickup_address: {
    name: "OWEG STORE",
    phone: "8797787877",
    email: "sales@oweg.in",
    address: "Nalasopara West",
    city: "Nallasopara",
    state: "Maharashtra",
    pin_code: "401203",
  },
  billing_customer_name: "Kajal Jha",
  billing_phone: "9860095326",
  billing_address: "Nallasopara East",
  billing_city: "Nallasopara",
  billing_state: "Maharashtra",
  billing_pincode: "401209",
  order_items: [{ name: "Purifier", sku: "19005160", units: 1, selling_price: 3999 }],
}

test("Velocity rates send grams and expose each serviceable carrier", async () => {
  await withEnv(
    {
      VELOCITY_API_TOKEN: "jwt-token",
      VELOCITY_BASE_URL: "https://shazam.velocity.in",
    },
    async () => {
      const mock = mockFetch((url) => {
        if (url.endsWith("/custom/api/v1/rates")) {
          return json({
            status: "SUCCESS",
            result: {
              serviceable_couriers: [
                {
                  carrier_id: "CARZB0CTTMHJD",
                  carrier_name: "Amazon Standard 5KG",
                  carrier_code: "ats",
                  service_level: "road",
                  expected_delivery: { delivery: { human_readable: "3 days" } },
                  charges: {
                    forward_freight_charges: 155,
                    cod_charges: 137.96,
                    rto_charges: 124,
                    total_forward_charges: 292.96,
                  },
                  platform_fee: 0,
                },
              ],
              shipment_details: { applicable_weight: 5328 },
            },
          })
        }
        return json({ message: "unexpected" }, 404)
      })
      try {
        const listed = await new VelocityProvider().listCouriers({
          pickup_postcode: "401203",
          delivery_postcode: "401209",
          weight: 3.5,
          length: 24,
          breadth: 29.2,
          height: 37,
          cod: true,
          declared_value: 6898,
        })
        const rates = mock.calls.find((call) => call.url.endsWith("/custom/api/v1/rates"))
        assert.equal(rates?.auth, "Bearer jwt-token")
        assert.equal(rates?.body.dead_weight, 3500)
        assert.equal(rates?.body.payment_method, "cod")
        assert.equal(rates?.body.shipment_value, 6898)
        assert.equal(listed.couriers.length, 1)
        assert.equal(listed.couriers[0].courier_name, "Amazon Standard 5KG")
        assert.equal(listed.couriers[0].courier_service, "CARZB0CTTMHJD")
        assert.equal(listed.couriers[0].rate, 292.96)
        assert.equal(listed.couriers[0].etd, "3 days")
      } finally {
        mock.restore()
      }
    }
  )
})

test("Velocity forward booking uses the selected carrier and warehouse id", async () => {
  await withEnv(
    {
      VELOCITY_API_TOKEN: "jwt-token",
      VELOCITY_BASE_URL: "https://shazam.velocity.in",
    },
    async () => {
      const mock = mockFetch((url) => {
        if (url.endsWith("/custom/api/v1/forward-order-orchestration")) {
          return json({
            status: 1,
            payload: {
              order_id: "ORDVELOCITY1",
              shipment_id: "SHIVELOCITY1",
              awb_code: "VEL123",
              label_url: "https://shazam.velocity.in/label.pdf",
            },
          })
        }
        return json({ message: "unexpected" }, 404)
      })
      try {
        const created = await new VelocityProvider().createForwardShipment(shipment)
        const booking = mock.calls.find((call) => call.url.endsWith("/custom/api/v1/forward-order-orchestration"))
        assert.equal(booking?.body.warehouse_id, "WHTEST1")
        assert.equal(booking?.body.carrier_id, "CARZB0CTTMHJD")
        assert.equal(booking?.body.order_id, "OWEG1306")
        assert.equal(booking?.body.external_id, "OWEG1306")
        assert.equal(booking?.body.payment_method, "COD")
        assert.equal(booking?.body.weight, 3.5)
        assert.equal(booking?.body.order_items[0].sku, "19005160")
        assert.equal(created.awb, "VEL123")
        assert.equal(created.shipment_id, "SHIVELOCITY1")
      } finally {
        mock.restore()
      }
    }
  )
})

test("Velocity cancel sends the AWB list and tracking reads shipment_status", async () => {
  await withEnv(
    {
      VELOCITY_API_TOKEN: "jwt-token",
      VELOCITY_BASE_URL: "https://shazam.velocity.in",
    },
    async () => {
      const mock = mockFetch((url) => {
        if (url.endsWith("/custom/api/v1/cancel-order")) {
          return json({ message: "Bulk Shipment cancellation is in progress. Please wait for some time." })
        }
        if (url.endsWith("/custom/api/v1/order-tracking")) {
          return json({
            result: {
              VEL123: {
                tracking_data: {
                  shipment_status: "in_transit",
                  shipment_track: [{ awb_code: "VEL123", current_status: "ready_for_pickup" }],
                  shipment_track_activities: [{ date: "2026-12-30 18:00:00", activity: "PICKED UP", location: "Nallasopara" }],
                  track_url: "https://www.velocityshipping.in/track/VEL123",
                },
              },
            },
          })
        }
        return json({ message: "unexpected" }, 404)
      })
      try {
        const provider = new VelocityProvider()
        await provider.cancelOrders(["VEL123"])
        const cancel = mock.calls.find((call) => call.url.endsWith("/custom/api/v1/cancel-order"))
        assert.deepEqual(cancel?.body.awbs, ["VEL123"])
        const tracked = await provider.trackByAwb("VEL123")
        assert.equal(tracked.current_status, "in_transit")
      } finally {
        mock.restore()
      }
    }
  )
})

test("Velocity HTTP errors include warehouse validation details", async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async () =>
    json(
      {
        meta: {
          status: 422,
          success: false,
          message: "Failed to create warehouse",
          details: "Phone number is invalid",
        },
      },
      422
    )) as typeof fetch
  try {
    await assert.rejects(
      () => requestJson("Velocity warehouse", "https://example.test/warehouse"),
      /Phone number is invalid/
    )
  } finally {
    globalThis.fetch = original
  }
})
