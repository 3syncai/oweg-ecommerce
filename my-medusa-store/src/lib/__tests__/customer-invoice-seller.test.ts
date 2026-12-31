import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  invoiceSellerFromVendor,
  resolveInvoiceVendorIds,
} from "../customer-invoice-seller"

test("customer invoice seller uses the order vendor store, not the Bihar platform default", () => {
  const seller = invoiceSellerFromVendor({
    store_name: "OWEG STORE - MUMBAI",
    name: "Mumbai Seller",
    store_address: "Shop 12",
    store_city: "Nallasopara",
    store_pincode: "401203",
    store_region: "Maharashtra",
    store_country: "India",
    gst_no: "27AAWCA5289L1ZO",
    pan_no: "AAWCA5289L",
  })

  assert.equal(seller.name, "OWEG STORE - MUMBAI")
  assert.match(seller.address, /Nallasopara/)
  assert.match(seller.address, /Maharashtra/)
  assert.equal(seller.gst, "27AAWCA5289L1ZO")
  assert.equal(seller.address.includes("DARBHANGA"), false)
  assert.equal(seller.gst.startsWith("10"), false)
})

test("invoice vendor ids come from order workflows first", () => {
  assert.deepEqual(
    resolveInvoiceVendorIds({
      metadata: { vendor_order_workflows: { ven_mumbai: { status: "accepted" } } },
    }),
    ["ven_mumbai"]
  )
})

test("customer invoice route attaches the order vendor as Sold By", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../api/store/orders/[id]/invoice/route.ts"),
    "utf8"
  )
  assert.match(source, /invoice_seller/)
  assert.match(source, /invoiceSellerFromVendor/)
})

test("order-placed email invoice attaches the order vendor as Sold By", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../subscribers/order-placed.ts"),
    "utf8"
  )
  assert.match(source, /invoice_seller/)
  assert.match(source, /invoiceSellerFromVendor/)
})
