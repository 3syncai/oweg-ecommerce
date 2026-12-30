import assert from "node:assert/strict"
import test from "node:test"
import { EkartProvider, resetEkartTokenCache } from "./ekart"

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

test("Ekart booking omits alternate phone when it matches the consignee phone", async () => {
  await withEnv(
    {
      EKART_CLIENT_ID: "client",
      EKART_USERNAME: "user",
      EKART_PASSWORD: "pass",
      EKART_BASE_URL: "https://app.elite.ekartlogistics.in",
      EKART_SELLER_GSTIN: "27AAWCA5289L1ZO",
    },
    async () => {
      resetEkartTokenCache()
      const calls: Array<{ url: string; body: any }> = []
      const original = globalThis.fetch
      globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
        const url = String(input)
        calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
        if (url.includes("/integrations/v2/auth/token/")) {
          return json({ access_token: "token", token_type: "Bearer", expires_in: 3600 })
        }
        if (url.endsWith("/api/v1/package/create")) {
          return json({ tracking_id: "EK123", status: true })
        }
        return json({ message: "unexpected" }, 404)
      }) as typeof fetch

      try {
        await new EkartProvider().createForwardShipment({
          order_id: "OWEG1306",
          payment_method: "COD",
          sub_total: 6898,
          courier_name: "Ekart Surface",
          pickup_location: "Primary 1",
          pickup_alias: "Primary 1",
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
        })
        const booking = calls.find((call) => call.url.endsWith("/api/v1/package/create"))
        assert.equal(booking?.body.drop_location.phone, 9860095326)
        assert.equal(booking?.body.consignee_alternate_phone, undefined)
      } finally {
        globalThis.fetch = original
        resetEkartTokenCache()
      }
    }
  )
})
