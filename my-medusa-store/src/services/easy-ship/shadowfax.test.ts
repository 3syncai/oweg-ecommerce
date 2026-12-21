import { test } from "node:test"
import assert from "node:assert/strict"
import { ShadowfaxProvider } from "./shadowfax"
import { getEasyShipProvider, parseEasyShipProviderName, resetEasyShipProviderCache } from "./index"

type Call = { url: string; method: string; body: any; headers: Record<string, string> }

function mockFetch(handler: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries((init.headers || {}) as Record<string, string>)) headers[key.toLowerCase()] = value
    const call = {
      url: String(input),
      method: String(init.method || "GET"),
      body: init.body ? JSON.parse(String(init.body)) : null,
      headers,
    }
    calls.push(call)
    const result = handler(call)
    return new Response(JSON.stringify(result.body), {
      status: result.status || 200,
      headers: { "content-type": "application/json" },
    })
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = original } }
}

const forwardPayload = {
  order_id: "order-vendor",
  pickup_address: {
    name: "Vendor Shop",
    phone: "9876543210",
    address: "12 Market Road",
    city: "Mumbai",
    state: "Maharashtra",
    pin_code: "400001",
  },
  billing_customer_name: "Customer",
  billing_phone: "9123456780",
  billing_address: "44 Lake View",
  billing_city: "Delhi",
  billing_state: "Delhi",
  billing_pincode: "110001",
  payment_method: "COD",
  sub_total: 799,
  weight: 0.8,
  length: 20,
  breadth: 15,
  height: 10,
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 2, selling_price: 399 }],
}

const reversePayload = {
  order_id: "return_1",
  pickup_customer_name: "Customer",
  pickup_phone: "9123456780",
  pickup_address: "44 Lake View",
  pickup_city: "Delhi",
  pickup_state: "Delhi",
  pickup_pincode: "110001",
  shipping_customer_name: "Vendor Shop",
  shipping_phone: "9876543210",
  shipping_address: "12 Market Road",
  shipping_city: "Mumbai",
  shipping_pincode: "400001",
  shipping_email: "vendor@example.test",
  sub_total: 799,
  weight: 0.8,
  length: 20,
  breadth: 15,
  height: 10,
  reason: "Size issue",
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 2, selling_price: 399 }],
}

function serviceability(url: string) {
  const parsed = new URL(url)
  const service = parsed.searchParams.get("service")
  const pincode = Number(parsed.searchParams.get("pincodes"))
  const tiers: Record<string, string[]> = {
    seller_pickup: ["Marketplace"],
    seller_delivery: ["RTS"],
    customer_delivery: ["Regular"],
    customer_pickup: ["Regular"],
  }
  return [{ code: pincode, services: tiers[service || ""] || [] }]
}

test("Shadowfax is registered as an Easy Ship provider", () => {
  assert.equal(parseEasyShipProviderName("Shadowfax"), "shadowfax")
  resetEasyShipProviderCache()
  assert.equal(getEasyShipProvider("shadowfax").name, "shadowfax")
  resetEasyShipProviderCache()
})

test("Shadowfax quotes forward and reverse rates including GST after serviceability", async () => {
  process.env.SHADOWFAX_API_TOKEN = "sfx-token"
  delete process.env.SHADOWFAX_AUTH_PREFIX
  delete process.env.SHADOWFAX_BASE_URL
  delete process.env.SHADOWFAX_MODE
  delete process.env.SHADOWFAX_SUPPLY_CHAIN
  const mock = mockFetch((call) => {
    if (call.url.includes("/v1/clients/serviceability/")) return { body: serviceability(call.url) }
    if (call.url.endsWith("/v1/clients/rate_calculator/")) {
      return {
        body: {
          message: "Success",
          zone: "E",
          shipping_rate: call.body.service === "reverse" ? "50.00" : "69.00",
          gst: call.body.service === "reverse" ? "9.00" : "12.42",
        },
      }
    }
    return { body: {} }
  })
  try {
    const provider = new ShadowfaxProvider()
    const forward = await provider.listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001", weight: 0.5, length: 10, breadth: 10, height: 10 })
    assert.equal(forward.couriers[0].courier_name, "Shadowfax Regular")
    assert.equal(forward.couriers[0].rate, 81.42)
    assert.equal(forward.couriers[0].freight_charge, 69)
    assert.equal(forward.couriers[0].gst_amount, 12.42)

    const reverse = await provider.listCouriers({ pickup_postcode: "110001", delivery_postcode: "400001", weight: 0.8, is_return: true })
    assert.equal(reverse.couriers[0].courier_name, "Shadowfax Reverse")
    assert.equal(reverse.couriers[0].rate, 59)

    const rateCalls = mock.calls.filter((call) => call.url.endsWith("/rate_calculator/"))
    assert.equal(rateCalls[0].body.service, "forward")
    assert.equal(rateCalls[0].body.origin_pincode, 400001)
    assert.equal(rateCalls[1].body.service, "reverse")
    assert.equal(rateCalls[1].body.origin_pincode, 110001)
    assert.equal(rateCalls[1].body.destination_pincode, 400001)
    assert.equal(mock.calls[0].headers.authorization, "Token sfx-token")
    assert.match(mock.calls[0].url, /^https:\/\/dale\.shadowfax\.in\/api\//)

    const services = mock.calls
      .filter((call) => call.url.includes("/serviceability/"))
      .map((call) => new URL(call.url).searchParams.get("service"))
    assert.ok(services.includes("seller_pickup"))
    assert.ok(services.includes("customer_delivery"))
    assert.ok(services.includes("customer_pickup"))
  } finally {
    mock.restore()
  }
})

test("Shadowfax rejects an unserviceable pincode before quoting", async () => {
  process.env.SHADOWFAX_API_TOKEN = "sfx-token"
  const mock = mockFetch((call) => {
    if (call.url.includes("/serviceability/")) return { body: [] }
    return { body: { message: "Success", shipping_rate: "10", gst: "1" } }
  })
  try {
    await assert.rejects(
      new ShadowfaxProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001", weight: 1 }),
      /not serviceable/
    )
    assert.equal(mock.calls.some((call) => call.url.includes("rate_calculator")), false)
  } finally {
    mock.restore()
  }
})

test("Shadowfax books forward COD orders and seller return pickups", async () => {
  process.env.SHADOWFAX_API_TOKEN = "sfx-token"
  const mock = mockFetch((call) => {
    if (call.url.endsWith("/v3/clients/orders/")) {
      return { body: { message: "Success", data: { id: 11, client_order_id: call.body.order_details.client_order_id, awb_number: "SF123" } } }
    }
    if (call.url.endsWith("/v1/clients/pickup/orders/")) {
      return { body: { message: "Success", data: { client_order_id: call.body.order_details.client_order_id, awb_number: "R123" } } }
    }
    return { body: {} }
  })
  try {
    const provider = new ShadowfaxProvider()
    const forward = await provider.createForwardShipment(forwardPayload)
    assert.equal(forward.awb, "SF123")
    const created = mock.calls.find((call) => call.url.endsWith("/v3/clients/orders/"))!
    assert.equal(created.method, "POST")
    assert.equal(created.body.order_details.payment_mode, "cod")
    assert.equal(created.body.order_details.cod_amount, 799)
    assert.equal(created.body.order_details.client_order_id, "order-vendor")
    assert.equal(created.body.pickup_details.pickup_type, "seller")
    assert.equal(created.body.pickup_details.pincode, 400001)
    assert.equal(created.body.customer_details.pincode, 110001)
    assert.equal(created.body.return_details.return_type, "seller")
    assert.equal(created.body.product_details[0].sku_id, "SHIRT")
    assert.equal(created.body.product_details[0].quantity, 2)

    const reverse = await provider.createReversePickup(reversePayload)
    assert.equal(reverse.awb, "R123")
    const pickup = mock.calls.find((call) => call.url.endsWith("/v1/clients/pickup/orders/"))!
    assert.equal(pickup.body.customer_details.pincode, 110001)
    assert.equal(pickup.body.return_details.return_type, "seller")
    assert.equal(pickup.body.return_details.pincode, 400001)
    assert.equal(pickup.body.return_details.contact, "9876543210")
    assert.equal(pickup.body.sku_details.length, 2)
    assert.equal(pickup.body.sku_details[0].return_reason, "Size issue")
  } finally {
    mock.restore()
  }
})

test("Shadowfax treats HTTP 200 Failure as a rejected booking", async () => {
  process.env.SHADOWFAX_API_TOKEN = "sfx-token"
  const mock = mockFetch(() => ({ body: { message: "Failure", errors: "Invalid Pickup Pincode" } }))
  try {
    await assert.rejects(new ShadowfaxProvider().createForwardShipment(forwardPayload), /Invalid Pickup Pincode/)
  } finally {
    mock.restore()
  }
})

test("Shadowfax tracks and cancels forward and reverse shipments", async () => {
  process.env.SHADOWFAX_API_TOKEN = "sfx-token"
  const mock = mockFetch((call) => {
    if (call.url.includes("/v4/clients/orders/SF123/track/")) {
      return {
        body: {
          message: "Success",
          order_details: { status: "delivered", status_display: "Delivered" },
          tracking_details: [{ status: "Delivered", remarks: "Delivered", location: "Delhi", created: "2026-12-20T10:00:00Z" }],
        },
      }
    }
    if (call.url.includes("/v4/clients/orders/R123/track/")) return { status: 400, body: { message: "Invalid AWB Number" } }
    if (call.url.endsWith("/v4/clients/requests/R123")) {
      return {
        body: {
          request_type: "pickup",
          client_request_id: "R123",
          status: "Picked",
          pickup_request_state_histories: [{ state: "Picked", comment: "Item picked up", current_location: "Delhi", created_at: "2026-12-20T10:00:00Z" }],
        },
      }
    }
    if (call.url.endsWith("/v3/clients/orders/cancel/")) {
      if (call.body.request_id === "R123") return { status: 400, body: { responseMsg: "Invalid AWB Number", responseCode: 400 } }
      return { body: { responseMsg: "Request has been marked as cancelled", responseCode: 200 } }
    }
    if (call.url.endsWith("/v2/clients/requests/mark_cancel")) {
      return { body: { responseMsg: "Request has been marked as cancelled", responseCode: 200 } }
    }
    return { body: {} }
  })
  try {
    const provider = new ShadowfaxProvider()
    const forward = await provider.trackByAwb("SF123")
    assert.equal(forward.current_status, "Delivered")
    const reverse = await provider.trackByAwb("R123")
    assert.equal(reverse.current_status, "Picked")

    await provider.cancelOrders(["SF123"])
    await provider.cancelOrders(["R123"])
    assert.ok(mock.calls.some((call) => call.url.endsWith("/v2/clients/requests/mark_cancel") && call.body.request_id === "R123"))
    assert.equal(provider.trackingUrlForAwb("SF123"), "https://shadowfax.in/track-order/SF123")
  } finally {
    mock.restore()
  }
})

test("Shadowfax reports missing credentials", async () => {
  const saved = {
    SHADOWFAX_API_TOKEN: process.env.SHADOWFAX_API_TOKEN,
    SHADOWFAX_TOKEN: process.env.SHADOWFAX_TOKEN,
    SHADOWFAX_API_KEY: process.env.SHADOWFAX_API_KEY,
  }
  delete process.env.SHADOWFAX_API_TOKEN
  delete process.env.SHADOWFAX_TOKEN
  delete process.env.SHADOWFAX_API_KEY
  try {
    await assert.rejects(
      new ShadowfaxProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001" }),
      /Shadowfax is not configured/
    )
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  }
})
