import assert from "node:assert/strict"
import test from "node:test"
import { Modules } from "@medusajs/framework/utils"
import { cancelBookedShipmentsForOrder } from "../cancel-booked-shipments"
import { ItlProvider } from "../../services/easy-ship/itl"
import { ShiprocketEasyShipProvider } from "../../services/easy-ship/shiprocket-adapter"

function memoryOrder(order: any) {
  const updates: any[] = []
  const service = {
    retrieveOrder: async () => order,
    updateOrders: async (_id: string, data: any) => {
      updates.push(data)
      order.metadata = data.metadata
      return order
    },
  }
  return {
    updates,
    container: {
      resolve: (key: string) => {
        if (key === Modules.ORDER) return service
        throw new Error(`unexpected resolve ${key}`)
      },
    },
  }
}

test("cancelled order cancels its ITL booking by AWB and marks the vendor booking cancelled", async () => {
  const previousMode = process.env.ITL_MODE
  process.env.ITL_MODE = "live"
  const calls: string[][] = []
  const original = ItlProvider.prototype.cancelOrders
  ItlProvider.prototype.cancelOrders = async (ids: string[]) => {
    calls.push(ids)
    return { cancelled: ids, status: "ok" }
  }

  const order = {
    id: "order_1",
    status: "canceled",
    metadata: {
      vendor_order_workflows: {
        vendor_a: {
          shipping_method: "easy",
          shipping_provider: "itl",
          shiprocket_awb: "86210010463",
          tracking_number: "86210010463",
          shiprocket_order_id: "ITL-ORD-1",
          easy_booking_status: "booked",
          admin_booked_at: "2026-12-21T00:00:00.000Z",
          label_url: "https://example.com/track",
        },
      },
    },
  }
  const store = memoryOrder(order)

  try {
    const results = await cancelBookedShipmentsForOrder(store.container, "order_1")
    assert.deepEqual(calls, [["86210010463"]])
    assert.equal(results.length, 1)
    assert.equal(results[0].cancelled, true)
    const workflow = order.metadata.vendor_order_workflows.vendor_a as any
    assert.equal(workflow.easy_booking_status, "cancelled")
    assert.equal(workflow.shiprocket_awb, null)
    assert.equal(workflow.label_url, null)
    assert.equal(workflow.easy_booking_cancel_awb, "86210010463")
    assert.equal(workflow.easy_booking_cancelled_by_order_cancellation, true)
  } finally {
    ItlProvider.prototype.cancelOrders = original
    if (previousMode === undefined) delete process.env.ITL_MODE
    else process.env.ITL_MODE = previousMode
  }
})

test("Shiprocket booking is cancelled with the Shiprocket order id", async () => {
  const calls: string[][] = []
  const original = ShiprocketEasyShipProvider.prototype.cancelOrders
  ShiprocketEasyShipProvider.prototype.cancelOrders = async (ids: string[]) => {
    calls.push(ids)
    return { message: "cancelled" }
  }
  const order = {
    id: "order_2",
    status: "canceled",
    metadata: {
      vendor_order_workflows: {
        vendor_b: {
          shipping_method: "easy",
          shipping_provider: "shiprocket",
          shiprocket_awb: "AWB2",
          shiprocket_order_id: "998877",
          easy_booking_status: "booked",
        },
      },
    },
  }
  try {
    const results = await cancelBookedShipmentsForOrder(memoryOrder(order).container, "order_2")
    assert.deepEqual(calls, [["998877"]])
    assert.equal(results[0].cancelled, true)
  } finally {
    ShiprocketEasyShipProvider.prototype.cancelOrders = original
  }
})

test("failed courier cancellation keeps the booking and stores the error for admin retry", async () => {
  const previousMode = process.env.ITL_MODE
  process.env.ITL_MODE = "live"
  const original = ItlProvider.prototype.cancelOrders
  ItlProvider.prototype.cancelOrders = async () => {
    throw new Error("ITL order/cancel returned non-JSON (HTTP 503): 503 Service Temporarily Unavailable")
  }
  const order = {
    id: "order_3",
    status: "canceled",
    metadata: {
      vendor_order_workflows: {
        vendor_c: {
          shipping_method: "easy",
          shipping_provider: "itl",
          shiprocket_awb: "AWB3",
          easy_booking_status: "booked",
        },
      },
    },
  }
  try {
    const results = await cancelBookedShipmentsForOrder(memoryOrder(order).container, "order_3")
    assert.equal(results[0].cancelled, false)
    assert.match(String(results[0].error), /503/)
    const workflow = order.metadata.vendor_order_workflows.vendor_c as any
    assert.equal(workflow.easy_booking_status, "booked")
    assert.equal(workflow.shiprocket_awb, "AWB3")
    assert.match(workflow.easy_booking_cancel_error, /503/)
  } finally {
    ItlProvider.prototype.cancelOrders = original
    if (previousMode === undefined) delete process.env.ITL_MODE
    else process.env.ITL_MODE = previousMode
  }
})

test("orders that are not cancelled and self-shipped orders do not call the courier", async () => {
  const original = ItlProvider.prototype.cancelOrders
  let called = 0
  ItlProvider.prototype.cancelOrders = async () => {
    called += 1
    return {}
  }
  try {
    const active = {
      id: "order_4",
      status: "pending",
      metadata: {
        vendor_order_workflows: {
          vendor_d: { shipping_method: "easy", shipping_provider: "itl", shiprocket_awb: "AWB4", easy_booking_status: "booked" },
        },
      },
    }
    assert.deepEqual(await cancelBookedShipmentsForOrder(memoryOrder(active).container, "order_4"), [])

    const selfShip = {
      id: "order_5",
      status: "canceled",
      metadata: {
        vendor_order_workflows: {
          vendor_e: { shipping_method: "self", self_awb: "SELF1" },
        },
      },
    }
    assert.deepEqual(await cancelBookedShipmentsForOrder(memoryOrder(selfShip).container, "order_5"), [])
    assert.equal(called, 0)
  } finally {
    ItlProvider.prototype.cancelOrders = original
  }
})

test("each vendor booking on a multi-vendor order is cancelled", async () => {
  const previousMode = process.env.ITL_MODE
  process.env.ITL_MODE = "live"
  const calls: string[][] = []
  const original = ItlProvider.prototype.cancelOrders
  ItlProvider.prototype.cancelOrders = async (ids: string[]) => {
    calls.push(ids)
    return { status: "ok" }
  }
  const order = {
    id: "order_6",
    status: "canceled",
    metadata: {
      vendor_order_workflows: {
        vendor_f: { shipping_method: "easy", shipping_provider: "itl", shiprocket_awb: "AWB-F", easy_booking_status: "booked" },
        vendor_g: { shipping_method: "easy", shipping_provider: "itl", shiprocket_awb: "AWB-G", easy_booking_status: "booked" },
        vendor_h: { shipping_method: "easy", shipping_provider: "itl", easy_booking_status: "cancelled" },
      },
    },
  }
  try {
    const results = await cancelBookedShipmentsForOrder(memoryOrder(order).container, "order_6")
    assert.deepEqual(calls, [["AWB-F"], ["AWB-G"]])
    assert.equal(results.length, 2)
    const workflows = order.metadata.vendor_order_workflows as any
    assert.equal(workflows.vendor_f.easy_booking_status, "cancelled")
    assert.equal(workflows.vendor_g.easy_booking_status, "cancelled")
  } finally {
    ItlProvider.prototype.cancelOrders = original
    if (previousMode === undefined) delete process.env.ITL_MODE
    else process.env.ITL_MODE = previousMode
  }
})
