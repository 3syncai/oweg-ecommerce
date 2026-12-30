import assert from "node:assert/strict"
import test from "node:test"
import {
  buildShiprocketForwardPayload,
  courierFacingOrderId,
} from "../vendor-order-workflow"

const vendorA = "01KSPSMZY56PQ91RCVAMWQ90J7"
const vendorB = "01KSPSMZY56PQ91RCVAMWQ90K8"

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: "order_01MA9D2V3DPOSBXH1EHEQD7AVT",
    display_id: 1306,
    created_at: "2026-12-30T10:00:00.000Z",
    email: "buyer@example.com",
    metadata: {
      vendor_order_workflows: {
        [vendorA]: { vendor_display_id: "1306" },
      },
    },
    shipping_address: {
      first_name: "Kajal",
      last_name: "Jha",
      address_1: "Nallasopara East",
      city: "Nallasopara",
      postal_code: "401209",
      province: "Maharashtra",
      country_code: "in",
      phone: "9860095326",
    },
    items: [],
    ...overrides,
  }
}

test("courier booking sends the storefront order number instead of the Medusa order id", () => {
  const payload = buildShiprocketForwardPayload(
    order() as any,
    [{ title: "Purifier", variant_sku: "19005160", quantity: 1, unit_price: 3999 }],
    vendorA,
    { pickup_location: "Primary 1", weight: 3.5, length: 24, breadth: 29.2, height: 37 }
  )
  assert.equal(payload.order_id, "1306")
  assert.equal(String(payload.order_id).includes("order_"), false)
})

test("multi-vendor courier booking keeps a unique display id per vendor slice", () => {
  const multi = order({
    metadata: {
      vendor_order_workflows: {
        [vendorA]: {},
        [vendorB]: {},
      },
    },
  })
  assert.equal(courierFacingOrderId(multi as any, vendorA), "1306-1")
  assert.equal(courierFacingOrderId(multi as any, vendorB), "1306-2")
})

test("cancelled rebooking uses a new display reference so couriers do not reject a duplicate 1306", () => {
  const id = courierFacingOrderId(order() as any, vendorA, {
    easy_booking_status: "cancelled",
  })
  assert.match(id, /^1306-R[0-9]+$/)
})

test("return pickup booking uses the display order number", () => {
  assert.equal(
    courierFacingOrderId(order() as any, vendorA, null, { reverse: true }),
    "1306-RET"
  )
})
