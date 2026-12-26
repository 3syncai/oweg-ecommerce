import { test } from "node:test"
import assert from "node:assert/strict"
import { formatVendorNewOrderId, vendorNewOrderEmailContent } from "../vendor-new-order-mailer"

test("vendor new-order email uses the requested copy and order id", () => {
  const content = vendorNewOrderEmailContent("1256-1")
  assert.equal(formatVendorNewOrderId("1256-1"), "#1256-1")
  assert.equal(content.subject, "New order received: #1256-1")
  assert.equal(
    content.text,
    [
      "Dear Vendor,",
      "",
      "We would like to inform you that a new order has been received.",
      "",
      "Order ID: #1256-1",
      "",
      "Kindly review the order details and proceed with the necessary processing.",
      "",
      "Thank you for your support.",
      "",
      "Best regards,",
      "OWEG",
    ].join("\n")
  )
  for (const line of [
    "Dear Vendor,",
    "We would like to inform you that a new order has been received.",
    "Order ID:",
    "#1256-1",
    "Kindly review the order details and proceed with the necessary processing.",
    "Thank you for your support.",
    "Best regards,",
    "OWEG",
  ]) {
    assert.ok(content.html.includes(line), line)
  }
})

test("vendor new-order email escapes the order id in HTML", () => {
  const content = vendorNewOrderEmailContent(`12<script>alert(1)</script>`)
  assert.equal(content.html.includes("<script>alert(1)</script>"), false)
  assert.ok(content.html.includes("#12&lt;script&gt;alert(1)&lt;/script&gt;"))
  assert.ok(content.text.includes("Order ID: #12<script>alert(1)</script>"))
})
