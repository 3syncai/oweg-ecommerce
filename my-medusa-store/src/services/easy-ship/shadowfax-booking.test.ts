import assert from "node:assert/strict"
import test from "node:test"
import { ShadowfaxProvider } from "./shadowfax"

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
  const calls: Array<{ url: string; body: any }> = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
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
  courier_service: "regular",
  weight: 3.5,
  length: 24,
  breadth: 29.2,
  height: 37,
  pickup_address: {
    name: "OWEG STORE",
    phone: "8797787877",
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

test("Shadowfax forward booking sends actual and volumetric weight in grams", async () => {
  await withEnv(
    {
      SHADOWFAX_API_TOKEN: "token",
      SHADOWFAX_BASE_URL: "https://dale.shadowfax.in/api",
      SHADOWFAX_MODE: undefined,
    },
    async () => {
      const mock = mockFetch((url) => {
        if (url.endsWith("/v3/clients/orders/")) {
          return json({ message: "Success", data: { awb_number: "SF123", client_order_id: "OWEG1306", id: 1 } })
        }
        return json({ message: "unexpected" }, 404)
      })
      try {
        await new ShadowfaxProvider().createForwardShipment(shipment)
        const booking = mock.calls.find((call) => call.url.endsWith("/v3/clients/orders/"))
        assert.equal(booking?.body.order_details.actual_weight, 3500)
        assert.equal(booking?.body.order_details.volumetric_weight, 5186)
      } finally {
        mock.restore()
      }
    }
  )
})

test("Shadowfax HTTP 400 surfaces the wallet error instead of the generic Failure message", async () => {
  await withEnv(
    {
      SHADOWFAX_API_TOKEN: "token",
      SHADOWFAX_BASE_URL: "https://dale.shadowfax.in/api",
      SHADOWFAX_MODE: undefined,
    },
    async () => {
      const mock = mockFetch(() =>
        json({ message: "Failure", errors: "Insufficient wallet balance for client 29356. Required: 46.02" }, 400)
      )
      try {
        await assert.rejects(
          () => new ShadowfaxProvider().createForwardShipment(shipment),
          /Insufficient wallet balance for client 29356\. Required: 46\.02/
        )
      } finally {
        mock.restore()
      }
    }
  )
})
