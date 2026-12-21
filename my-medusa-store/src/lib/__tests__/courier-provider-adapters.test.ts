import { test } from "node:test"
import assert from "node:assert/strict"
import { EkartProvider } from "../../services/easy-ship/ekart"
import { EnviaProvider } from "../../services/easy-ship/envia"
import { DtdcProvider } from "../../services/easy-ship/dtdc"
import { getEasyShipProvider, parseEasyShipProviderName, resetEasyShipProviderCache } from "../../services/easy-ship"

type Call = { url: string; method: string; body: any; headers: Record<string, string> }

function mockFetch(handler: (call: Call) => unknown) {
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const call: Call = {
      url: String(input),
      method: String(init.method || "GET"),
      body: init.body ? JSON.parse(String(init.body)) : null,
      headers: (init.headers || {}) as Record<string, string>,
    }
    calls.push(call)
    const result = handler(call)
    return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = original } }
}

const forwardPayload = {
  order_id: "OWEG-1",
  pickup_location: "oweg-vendor",
  pickup_alias: "oweg-vendor",
  pickup_address: {
    name: "Vendor Shop",
    phone: "9876543210",
    email: "vendor@example.test",
    address: "12 Market Road",
    city: "Mumbai",
    state: "Maharashtra",
    pin_code: "400001",
    gstin: "27ABCDE1234F1Z5",
  },
  billing_customer_name: "Customer",
  billing_phone: "9123456780",
  billing_email: "customer@example.test",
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
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 1, selling_price: 799 }],
  courier_name: "Ekart Surface",
  courier_service: "SURFACE",
}

const reversePayload = {
  order_id: "return_1",
  vendor_pickup_alias: "oweg-vendor",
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
  payment_method: "Prepaid",
  sub_total: 799,
  weight: 0.8,
  length: 20,
  breadth: 15,
  height: 10,
  reason: "Size issue",
  order_items: [{ name: "Shirt", sku: "SHIRT", units: 1, selling_price: 799 }],
  courier_service: "ground",
  courier_carrier: "dtdc",
}

test("provider names include Ekart, Envia, DTDC and the dtc alias", () => {
  assert.equal(parseEasyShipProviderName("dtc"), "dtdc")
  assert.equal(parseEasyShipProviderName("Ekart"), "ekart")
  assert.equal(parseEasyShipProviderName("envia"), "envia")
  assert.equal(parseEasyShipProviderName("unknown"), undefined)
  resetEasyShipProviderCache()
  assert.equal(getEasyShipProvider("ekart").name, "ekart")
  assert.equal(getEasyShipProvider("envia").name, "envia")
  assert.equal(getEasyShipProvider("dtdc").name, "dtdc")
  resetEasyShipProviderCache()
})

test("Ekart quotes surface and express, books forward and reverse with registered seller alias", async () => {
  process.env.EKART_CLIENT_ID = "client"
  process.env.EKART_USERNAME = "user"
  process.env.EKART_PASSWORD = "pass"
  const mock = mockFetch((call) => {
    if (call.url.includes("/auth/token/")) return { access_token: "tok", token_type: "Bearer", expires_in: 3600 }
    if (call.url.endsWith("/data/v3/serviceability")) {
      const express = call.body.serviceType === "EXPRESS"
      return [{
        courierGroup: "Ekart",
        tat: { min: 2, max: 4 },
        forwardDeliveredCharges: { forwardFreight: "40", totalForwardDeliveredEstimate: express ? "70" : "55", codCharges: "10" },
        reverseDeliveredCharges: { reverseFreight: "45", totalReverseDeliveredCharges: express ? "80" : "60" },
      }]
    }
    if (call.url.endsWith("/api/v1/package/create")) return { status: true, tracking_id: "EK123" }
    return {}
  })
  try {
    const ekart = new EkartProvider()
    const forward = await ekart.listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001", weight: 0.8, cod: true, declared_value: 799 })
    assert.deepEqual(forward.couriers.map((courier) => [courier.courier_service, courier.rate]), [["SURFACE", 55], ["EXPRESS", 70]])

    const reverseQuotes = await ekart.listCouriers({ pickup_postcode: "110001", delivery_postcode: "400001", weight: 0.8, is_return: true })
    assert.deepEqual(reverseQuotes.couriers.map((courier) => courier.rate), [60, 80])
    const reverseRateCall = mock.calls.filter((call) => call.url.endsWith("/data/v3/serviceability")).at(-1)!
    assert.equal(reverseRateCall.body.pickupPincode, "400001")
    assert.equal(reverseRateCall.body.dropPincode, "110001")

    const created = await ekart.createForwardShipment(forwardPayload)
    assert.equal(created.awb, "EK123")
    const forwardCreate = mock.calls.filter((call) => call.url.endsWith("/api/v1/package/create")).at(-1)!
    assert.equal(forwardCreate.method, "PUT")
    assert.equal(forwardCreate.body.payment_mode, "COD")
    assert.equal(forwardCreate.body.pickup_location.name, "oweg-vendor")
    assert.equal(forwardCreate.body.drop_location.pin, 110001)
    assert.equal(forwardCreate.body.weight, 800)
    assert.equal(forwardCreate.body.seller_gst_tin, "27ABCDE1234F1Z5")

    await ekart.createReversePickup({ ...reversePayload, courier_service: "EXPRESS" })
    const reverseCreate = mock.calls.filter((call) => call.url.endsWith("/api/v1/package/create")).at(-1)!
    assert.equal(reverseCreate.body.payment_mode, "Pickup")
    assert.equal(reverseCreate.body.service, "EXPRESS")
    assert.equal(reverseCreate.body.pickup_location.name, "oweg-vendor")
    assert.equal(reverseCreate.body.drop_location.pin, 110001)
    assert.equal(reverseCreate.body.return_reason, "Size issue")
  } finally {
    mock.restore()
  }
})

test("Envia lists carrier services and books the selected carrier and service, including returns", async () => {
  process.env.ENVIA_API_TOKEN = "envia-token"
  const mock = mockFetch((call) => {
    if (call.url.endsWith("/ai/shipping/rate")) {
      return {
        results: [
          { carrier: "ekart", data: { data: [{ carrier: "ekart", service: "surface", serviceDescription: "Ekart Surface", totalPrice: 62, currency: "INR", deliveryEstimate: "3 days" }] } },
          { carrier: "dtdc", data: { data: [{ carrier: "dtdc", service: "ground", serviceDescription: "DTDC Ground", totalPrice: 58, currency: "INR" }] } },
        ],
      }
    }
    if (call.url.endsWith("/ship/generate/")) return { data: [{ trackingNumber: "ENV123", shipmentId: 77, label: "https://labels.example/env.pdf" }] }
    return {}
  })
  try {
    const envia = new EnviaProvider()
    const listed = await envia.listCouriers({
      pickup_postcode: "400001",
      delivery_postcode: "110001",
      origin_address: { city: "Mumbai", state: "Maharashtra" },
      destination_address: { city: "Delhi", state: "Delhi" },
    })
    assert.deepEqual(listed.couriers.map((courier) => [courier.courier_carrier, courier.courier_service, courier.rate]), [["dtdc", "ground", 58], ["ekart", "surface", 62]])
    const rateCall = mock.calls.find((call) => call.url.endsWith("/ai/shipping/rate"))!
    assert.equal(rateCall.body.origin_state, "MH")
    assert.equal(rateCall.body.destination_state, "DL")

    const created = await envia.createForwardShipment({ ...forwardPayload, courier_carrier: "ekart", courier_service: "surface" })
    assert.equal(created.awb, "ENV123")
    const label = mock.calls.filter((call) => call.url.endsWith("/ship/generate/")).at(-1)!
    assert.equal(label.body.shipment.carrier, "ekart")
    assert.equal(label.body.shipment.service, "surface")
    assert.equal(label.body.origin.postalCode, "400001")
    assert.equal(label.body.destination.postalCode, "110001")
    assert.equal(label.body.origin.state, "MH")
    assert.deepEqual(label.body.packages[0].additionalServices, [{ service: "cash_on_delivery", data: { amount: "799" } }])

    await envia.createReversePickup(reversePayload)
    const reverse = mock.calls.filter((call) => call.url.endsWith("/ship/generate/")).at(-1)!
    assert.equal(reverse.body.shipment.carrier, "dtdc")
    assert.equal(reverse.body.origin.postalCode, "110001")
    assert.equal(reverse.body.destination.postalCode, "400001")
    assert.equal(reverse.body.packages[0].additionalServices, undefined)
  } finally {
    mock.restore()
  }
})

test("DTDC quotes service types and books forward and reverse consignments", async () => {
  process.env.DTDC_API_KEY = "key"
  process.env.DTDC_CUSTOMER_CODE = "CUST"
  process.env.DTDC_SERVICE_TYPES = "B2C PRIORITY,B2C GROUND ECONOMY"
  process.env.DTDC_RATE_CARD = JSON.stringify({ "B2C PRIORITY": [{ upto_kg: 1, rate: 90 }], "B2C GROUND ECONOMY": [{ upto_kg: 1, rate: 50 }] })
  delete process.env.DTDC_SERVICEABILITY_PATH
  delete process.env.DTDC_BOOKING_ENABLED
  delete process.env.DTDC_BASE_URL
  const mock = mockFetch((call) => {
    if (call.url.includes("/PincodeApiCall")) {
      return { SERV_LIST: [{ b2C_SERVICEABLE: "YES", b2C_COD_Serviceable: "YES" }] }
    }
    if (call.url.includes("/softdata")) return { success: true, data: [{ success: true, reference_number: "D123" }] }
    return {}
  })
  try {
    const dtdc = new DtdcProvider()
    const listed = await dtdc.listCouriers({
      pickup_postcode: "400001",
      delivery_postcode: "110001",
      weight: 0.8,
      origin_address: { name: "Vendor Shop", phone: "9876543210", address: "12 Market Road", city: "Mumbai", state: "Maharashtra" },
      destination_address: { name: "Customer", phone: "9123456780", address: "44 Lake View", city: "Delhi", state: "Delhi" },
    })
    assert.deepEqual(listed.couriers.map((courier) => [courier.courier_service, courier.rate]), [["B2C GROUND ECONOMY", 50], ["B2C PRIORITY", 90]])

    const created = await dtdc.createForwardShipment({ ...forwardPayload, courier_service: "B2C PRIORITY" })
    assert.equal(created.awb, "D123")
    const forwardCall = mock.calls.filter((call) => call.url.includes("/softdata")).at(-1)!
    const forward = forwardCall.body.consignments?.[0] || forwardCall.body
    assert.equal(forward.service_type_id, "B2C PRIORITY")
    assert.equal(forward.consignment_type, "forward")
    assert.equal(forward.origin_details.pincode, "400001")
    assert.equal(forward.destination_details.pincode, "110001")
    assert.equal(forward.cod_amount, "799")
    assert.equal(forwardCall.headers["api-key"], "key")
    assert.match(forwardCall.url, /^https:\/\/dtdcapi\.shipsy\.io\//)

    await dtdc.createReversePickup({ ...reversePayload, courier_service: "B2C GROUND ECONOMY" })
    const reverseCall = mock.calls.filter((call) => call.url.includes("/softdata")).at(-1)!
    const reverse = reverseCall.body.consignments?.[0] || reverseCall.body
    assert.equal(reverse.consignment_type, "reverse")
    assert.equal(reverse.service_type_id, "B2C GROUND ECONOMY")
    assert.equal(reverse.origin_details.pincode, "110001")
    assert.equal(reverse.destination_details.pincode, "400001")
    assert.equal(reverse.cod_amount, "0")
  } finally {
    mock.restore()
  }
})

test("unconfigured providers report missing credentials", async () => {
  const saved = {
    EKART_CLIENT_ID: process.env.EKART_CLIENT_ID,
    ENVIA_API_TOKEN: process.env.ENVIA_API_TOKEN,
    ENVIA_TOKEN: process.env.ENVIA_TOKEN,
    DTDC_API_KEY: process.env.DTDC_API_KEY,
  }
  delete process.env.EKART_CLIENT_ID
  delete process.env.ENVIA_API_TOKEN
  delete process.env.ENVIA_TOKEN
  delete process.env.DTDC_API_KEY
  try {
    await assert.rejects(new EkartProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001" }), /Ekart is not configured/)
    await assert.rejects(new EnviaProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001" }), /Envia is not configured/)
    await assert.rejects(new DtdcProvider().listCouriers({ pickup_postcode: "400001", delivery_postcode: "110001" }), /DTDC is not configured/)
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  }
})
