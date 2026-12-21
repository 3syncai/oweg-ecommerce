import { test } from "node:test"
import assert from "node:assert/strict"
import { XpressbeesProvider, resetXpressbeesTokenCache } from "./xpressbees"
import { getEasyShipProvider, parseEasyShipProviderName, resetEasyShipProviderCache, easyShipDisplayName } from "./index"

type Call = { url: string; method: string; body: any; headers: Record<string, string> }

function mockFetch(handler: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries((init.headers || {}) as Record<string, string>)) headers[key.toLowerCase()] = value
    const call = { url: String(input), method: String(init.method || "GET"), body: init.body ? JSON.parse(String(init.body)) : null, headers }
    calls.push(call)
    const result = handler(call)
    return new Response(JSON.stringify(result.body), { status: result.status || 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = original } }
}

function configure() {
  resetXpressbeesTokenCache()
  process.env.XPRESSBEES_EMAIL = "seller@example.test"
  process.env.XPRESSBEES_PASSWORD = "secret"
  delete process.env.XPRESSBEES_API_TOKEN
  delete process.env.XPRESSBEES_BASE_URL
  delete process.env.XPRESSBEES_MODE
  delete process.env.XPRESSBEES_WAREHOUSE_NAME
  delete process.env.XPRESSBEES_WAREHOUSE_MAP
  delete process.env.XPRESSBEES_AUTO_PICKUP
}

const forwardRates = {
  status: true,
  data: [
    { id: "1", name: "Surface Xpressbees 0.5 K.G", freight_charges: 63, cod_charges: 40, total_charges: 103, min_weight: 500, chargeable_weight: 1000 },
    { id: "6", name: "Air Xpressbees 0.5 K.G", freight_charges: 63, cod_charges: 0, total_charges: 63, min_weight: 500, chargeable_weight: 500 },
    { id: "8", name: "Express Reverse", freight_charges: 50, cod_charges: 0, total_charges: 50, min_weight: 500, chargeable_weight: 500 },
  ],
}

const forwardPayload = {
  order_id: "order_01JABCDEFGHIJKLMNOPQRSTUV-vendor12",
  pickup_location: "v-vendor12-abc123",
  pickup_address: { name: "Vendor Shop", phone: "9876543210", address: "12 Market Road", city: "Mumbai", state: "Maharashtra", pin_code: "400001" },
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
  courier_service: "1",
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 2, selling_price: 399 }],
}

const reversePayload = {
  order_id: "return_01JRETURNREQUESTIDENTIFIER",
  pickup_location: "v-vendor12-abc123",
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
  shipping_state: "Maharashtra",
  shipping_pincode: "400001",
  sub_total: 799,
  weight: 0.8,
  length: 20,
  breadth: 15,
  height: 10,
  courier_service: "8",
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 2, selling_price: 399 }],
}

function login(call: Call) {
  if (call.url.endsWith("/api/users/login")) return { body: { status: true, data: "xb-token" } }
  return null
}

test("Xpressbees is registered as an Easy Ship provider", () => {
  assert.equal(parseEasyShipProviderName("Xpressbees"), "xpressbees")
  assert.equal(parseEasyShipProviderName("xb"), "xpressbees")
  assert.equal(easyShipDisplayName("xpressbees"), "Xpressbees")
  resetEasyShipProviderCache()
  assert.equal(getEasyShipProvider("xpressbees").name, "xpressbees")
  resetEasyShipProviderCache()
})

test("Xpressbees quotes forward services in grams and excludes reverse services", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || { body: forwardRates })
  try {
    const result = await new XpressbeesProvider().listCouriers({
      pickup_postcode: "400001", delivery_postcode: "110001", weight: 0.8, length: 20, breadth: 15, height: 10, cod: true, declared_value: 799,
    })
    const rateCall = mock.calls.find((call) => call.url.endsWith("/api/courier/serviceability"))!
    assert.equal(rateCall.headers.authorization, "Bearer xb-token")
    assert.equal(rateCall.body.origin, "400001")
    assert.equal(rateCall.body.destination, "110001")
    assert.equal(rateCall.body.payment_type, "cod")
    assert.equal(rateCall.body.weight, "800")
    assert.deepEqual(result.couriers.map((courier) => [courier.courier_name, courier.rate, courier.courier_service]), [
      ["Air Xpressbees 0.5 K.G", 63, "6"],
      ["Surface Xpressbees 0.5 K.G", 103, "1"],
    ])
    assert.equal(result.couriers[1].charge_weight, 1)
    assert.equal(mock.calls.filter((call) => call.url.endsWith("/api/users/login")).length, 1)
  } finally {
    mock.restore()
  }
})

test("Xpressbees quotes reverse services from the customer to the vendor", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || { body: forwardRates })
  try {
    const result = await new XpressbeesProvider().listCouriers({
      pickup_postcode: "110001", delivery_postcode: "400001", weight: 0.5, length: 10, breadth: 10, height: 10, is_return: true,
    })
    const rateCall = mock.calls.find((call) => call.url.endsWith("/api/courier/serviceability"))!
    assert.equal(rateCall.body.payment_type, "reverse")
    assert.equal(rateCall.body.is_reverse, 1)
    assert.equal(rateCall.body.origin, "110001")
    assert.deepEqual(result.couriers.map((courier) => [courier.courier_name, courier.rate, courier.courier_service]), [["Express Reverse", 50, "8"]])
  } finally {
    mock.restore()
  }
})

test("Xpressbees reports unserviceable routes", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || { body: { status: false, message: "Pincode is not serviceable" } })
  try {
    await assert.rejects(
      () => new XpressbeesProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "999999", weight: 0.5 }),
      (error: any) => error.code === "PINCODE_NOT_SERVICEABLE"
    )
  } finally {
    mock.restore()
  }
})

test("Xpressbees registers a vendor pickup warehouse when none matches", async () => {
  configure()
  let created = false
  const mock = mockFetch((call) => {
    const auth = login(call)
    if (auth) return auth
    if (call.url.includes("/api/warehouse/list")) {
      return { body: { status: true, data: { records: created ? [{ id: 4, name: "v-vendor12-abc123", zip: "400001", address_1: "12 Market Road", phone: "9876543210" }] : [] } } }
    }
    if (call.url.endsWith("/api/warehouse/create")) {
      created = true
      return { body: { status: true, message: "Warehouse saved successfully" } }
    }
    return { body: {} }
  })
  try {
    const result = await new XpressbeesProvider().ensurePickup({
      pickup_location: "v-vendor12-abc123", name: "Vendor Shop", email: "vendor@example.test", phone: "9876543210",
      address: "12 Market Road", city: "Mumbai", state: "Maharashtra", country: "India", pin_code: "400001",
    })
    assert.equal(result.pickup_location, "v-vendor12-abc123")
    const create = mock.calls.find((call) => call.url.endsWith("/api/warehouse/create"))!
    assert.equal(create.body.name, "v-vendor12-abc123")
    assert.equal(create.body.zip, "400001")
    assert.ok(create.body.name.length <= 20)
  } finally {
    mock.restore()
  }
})

test("Xpressbees reuses a registered warehouse with the same vendor address", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || (call.url.includes("/api/warehouse/list")
    ? { body: { status: true, data: [{ id: 9, name: "warehouse 1", zip: "400001", address_1: "12 Market Road", phone: "9876543210" }] } }
    : { body: {} }))
  try {
    const result = await new XpressbeesProvider().ensurePickup({
      pickup_location: "v-other-000000", name: "Vendor Shop", email: "vendor@example.test", phone: "9876543210",
      address: "12 Market Road", city: "Mumbai", state: "Maharashtra", country: "India", pin_code: "400001",
    })
    assert.equal(result.pickup_location, "warehouse 1")
    assert.equal(mock.calls.some((call) => call.url.endsWith("/api/warehouse/create")), false)
  } finally {
    mock.restore()
  }
})

test("Xpressbees books the selected forward courier with COD amount and label", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || {
    body: {
      status: true,
      data: { order_id: 19177931, shipment_id: 9590285, awb_number: "14344940342223", courier_id: "1", courier_name: "Surface Xpressbees 0.5 K.G", label: "https://xb-files.s3.amazonaws.com/labels/a.pdf" },
    },
  })
  try {
    const result = await new XpressbeesProvider().createForwardShipment(forwardPayload)
    const booking = mock.calls.find((call) => call.url.endsWith("/api/shipments2"))!
    assert.equal(booking.body.courier_id, "1")
    assert.equal(booking.body.payment_type, "cod")
    assert.equal(booking.body.collectable_amount, "799.00")
    assert.equal(booking.body.package_weight, 800)
    assert.equal(booking.body.pickup.warehouse_name, "v-vendor12-abc123")
    assert.equal(booking.body.pickup.pincode, "400001")
    assert.equal(booking.body.consignee.pincode, "110001")
    assert.equal(booking.body.request_auto_pickup, "yes")
    assert.ok(booking.body.order_number.length <= 20)
    assert.equal(booking.body.order_items[0].qty, "2")
    assert.equal(result.awb, "14344940342223")
    assert.equal(result.label_url, "https://xb-files.s3.amazonaws.com/labels/a.pdf")
    assert.equal(result.shipment_id, 9590285)
  } finally {
    mock.restore()
  }
})

test("Xpressbees books a reverse pickup from the customer to the vendor warehouse", async () => {
  configure()
  const mock = mockFetch((call) => {
    const auth = login(call)
    if (auth) return auth
    if (call.url.includes("/api/warehouse/list")) {
      return { body: { status: true, data: [{ name: "v-vendor12-abc123", zip: "400001", address_1: "12 Market Road" }] } }
    }
    if (call.url.endsWith("/api/reverseshipments")) {
      return { body: { status: true, data: { order_id: 19194765, shipment_id: 9596391, awb_number: "24344980512857", courier_id: "8", courier_name: "Express Reverse", payment_type: "reverse" } } }
    }
    return { body: {} }
  })
  try {
    const result = await new XpressbeesProvider().createReversePickup(reversePayload)
    const booking = mock.calls.find((call) => call.url.endsWith("/api/reverseshipments"))!
    assert.equal(booking.body.consignee.pincode, "110001")
    assert.equal(booking.body.consignee.name, "Customer")
    assert.equal(booking.body.pickup.pincode, "400001")
    assert.equal(booking.body.pickup.warehouse_name, "v-vendor12-abc123")
    assert.equal(booking.body.courier_id, "8")
    assert.equal(booking.body.product_qty, "2")
    assert.equal(booking.body.qccheck, "0")
    assert.equal(booking.body.package_weight, 800)
    assert.ok(booking.body.order_id.length <= 20)
    assert.equal(result.awb, "24344980512857")
  } finally {
    mock.restore()
  }
})

test("Xpressbees finds the courier id by name when the quote service is missing", async () => {
  configure()
  const mock = mockFetch((call) => {
    const auth = login(call)
    if (auth) return auth
    if (call.url.endsWith("/api/courier/serviceability")) return { body: forwardRates }
    return { body: { status: true, data: { order_id: 1, shipment_id: 2, awb_number: "AWB9" } } }
  })
  try {
    const { courier_service, ...payload } = forwardPayload
    await new XpressbeesProvider().createForwardShipment({ ...payload, courier_name: "Air Xpressbees 0.5 K.G" })
    assert.equal(mock.calls.find((call) => call.url.endsWith("/api/shipments2"))!.body.courier_id, "6")
  } finally {
    mock.restore()
  }
})

test("Xpressbees surfaces booking rejection messages", async () => {
  configure()
  const mock = mockFetch((call) => login(call) || { body: { status: false, message: "Consignee name is required\n" } })
  try {
    await assert.rejects(() => new XpressbeesProvider().createForwardShipment(forwardPayload), /Consignee name is required/)
  } finally {
    mock.restore()
  }
})

test("Xpressbees tracks and cancels by AWB", async () => {
  configure()
  const mock = mockFetch((call) => {
    const auth = login(call)
    if (auth) return auth
    if (call.url.includes("/api/shipments2/track/")) {
      return { body: { status: true, data: { awb_number: "14344940342223", status: "delivered", history: [{ status_code: "DL", location: "Delhi", event_time: "2026-12-20 10:00", message: "SHIPMENT DELIVERED" }] } } }
    }
    return { body: { status: true, message: "Shipment Cancelled" } }
  })
  try {
    const provider = new XpressbeesProvider()
    const tracking: any = await provider.trackByAwb("14344940342223")
    assert.equal(tracking.current_status, "delivered")
    assert.equal(tracking.tracking_data.shipment_track_activities[0].activity, "SHIPMENT DELIVERED")
    await provider.cancelOrders(["14344940342223"])
    const cancel = mock.calls.find((call) => call.url.endsWith("/api/shipments2/cancel"))!
    assert.deepEqual(cancel.body, { awb: "14344940342223" })
    assert.equal(provider.trackingUrlForAwb("14344940342223"), "https://www.xpressbees.com/track?isawb=Yes&track=14344940342223")
  } finally {
    mock.restore()
  }
})

test("Xpressbees requires credentials", async () => {
  configure()
  delete process.env.XPRESSBEES_EMAIL
  delete process.env.XPRESSBEES_PASSWORD
  await assert.rejects(() => new XpressbeesProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001" }), /XPRESSBEES_EMAIL/)
})
