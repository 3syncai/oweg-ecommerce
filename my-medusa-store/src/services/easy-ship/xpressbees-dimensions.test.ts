import assert from "node:assert/strict"
import test from "node:test"
import { resetXpressbeesTokenCache, XpressbeesProvider } from "./xpressbees"

type Call = { url: string; body: any }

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
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input)
    const body = init.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, body })
    return handler(url, init)
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

test("Xpressbees serviceability rounds decimal package sides up to whole centimetres", async () => {
  await withEnv(
    {
      XPRESSBEES_EMAIL: "store@example.com",
      XPRESSBEES_PASSWORD: "secret",
      XPRESSBEES_API_TOKEN: undefined,
      XPRESSBEES_BASE_URL: "https://shipment.xpressbees.com/api",
      XPRESSBEES_MODE: undefined,
    },
    async () => {
      resetXpressbeesTokenCache()
      const mock = mockFetch((url) => {
        if (url.endsWith("/users/login")) return json({ status: true, data: "token" })
        if (url.endsWith("/courier/serviceability")) {
          return json({
            status: true,
            data: [{ id: "1", name: "Surface Xpressbees 0.5 K.G", total_charges: 80, freight_charges: 60, min_weight: 500 }],
          })
        }
        return json({ status: false, message: "unexpected" }, 404)
      })
      try {
        await new XpressbeesProvider().listCouriers({
          pickup_postcode: "401203",
          delivery_postcode: "401209",
          weight: 3.5,
          length: 24,
          breadth: 29.2,
          height: 37,
          declared_value: 6898,
          cod: true,
        })
        const rates = mock.calls.find((call) => call.url.endsWith("/courier/serviceability"))
        assert.equal(rates?.body.length, "24")
        assert.equal(rates?.body.breadth, "30")
        assert.equal(rates?.body.height, "37")
      } finally {
        mock.restore()
        resetXpressbeesTokenCache()
      }
    }
  )
})

test("Xpressbees forward booking sends integer package dimensions", async () => {
  await withEnv(
    {
      XPRESSBEES_EMAIL: "store@example.com",
      XPRESSBEES_PASSWORD: "secret",
      XPRESSBEES_API_TOKEN: undefined,
      XPRESSBEES_BASE_URL: "https://shipment.xpressbees.com/api",
      XPRESSBEES_MODE: undefined,
      XPRESSBEES_WAREHOUSE_NAME: "OWEG STORE",
      XPRESSBEES_WAREHOUSE_MAP: undefined,
    },
    async () => {
      resetXpressbeesTokenCache()
      const mock = mockFetch((url) => {
        if (url.endsWith("/users/login")) return json({ status: true, data: "token" })
        if (url.endsWith("/shipments2")) {
          return json({
            status: true,
            data: { order_id: 1, shipment_id: 2, awb_number: "14344940342223", courier_id: "1" },
          })
        }
        return json({ status: false, message: "unexpected" }, 404)
      })
      try {
        await new XpressbeesProvider().createForwardShipment({
          order_id: "OWEG1306",
          payment_method: "COD",
          sub_total: 6898,
          courier_service: "1",
          pickup_location: "OWEG STORE",
          weight: 3.5,
          length: 24.1,
          breadth: 29.2,
          height: 36.2,
          pickup_address: {
            name: "OWEG STORE",
            phone: "8797787877",
            address: "Nalasopara",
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
        })
        const booking = mock.calls.find((call) => call.url.endsWith("/shipments2"))
        assert.equal(booking?.body.package_length, 25)
        assert.equal(booking?.body.package_breadth, 30)
        assert.equal(booking?.body.package_height, 37)
      } finally {
        mock.restore()
        resetXpressbeesTokenCache()
      }
    }
  )
})
