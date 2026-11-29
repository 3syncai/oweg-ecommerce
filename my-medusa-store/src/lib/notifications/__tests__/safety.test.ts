import assert from "node:assert/strict"
import test from "node:test"
import { externalDeliveryAllowed, notificationsEnabled, notify } from "../service"
import { sweepStart } from "../sweeps"

const reset = () => { delete process.env.NOTIFICATIONS_ENABLED; delete process.env.NOTIFICATIONS_CANARY_IDS; delete process.env.NOTIFICATIONS_SWEEP_START }

test("everything is off by default", async () => {
  reset()
  assert.equal(notificationsEnabled(), false)
  let queried = false
  const db = { query: async () => { queried = true; return { rows: [], rowCount: 0 } } }
  const result = await notify({ recipientType: "customer", recipientId: "cus_1", event: "order_placed", title: "t", body: "b" }, db as never)
  assert.equal(result.id, null)
  assert.equal(queried, false)
})

test("canary list limits external delivery only to listed ids", () => {
  reset()
  assert.equal(externalDeliveryAllowed("cus_2"), true)
  process.env.NOTIFICATIONS_CANARY_IDS = "cus_1, vendor_9"
  assert.equal(externalDeliveryAllowed("cus_1"), true)
  assert.equal(externalDeliveryAllowed("vendor_9"), true)
  assert.equal(externalDeliveryAllowed("cus_2"), false)
  reset()
})

test("sweep start requires a valid date", () => {
  reset()
  assert.equal(sweepStart(), null)
  process.env.NOTIFICATIONS_SWEEP_START = "garbage"
  assert.equal(sweepStart(), null)
  process.env.NOTIFICATIONS_SWEEP_START = "2026-12-01T00:00:00Z"
  assert.equal(sweepStart()?.toISOString(), "2026-12-01T00:00:00.000Z")
  reset()
})
