import { test } from "node:test"
import assert from "node:assert/strict"
import ExcelJS from "exceljs"
import sharp from "sharp"
import { catalogueRows, catalogueQuery, type Offer } from "../catalogue"
import { parseProductFilters } from "../filters"
import { makeWorkbook } from "../workbook"
import { allowedImage } from "../thumbnails"
import { canAccessAdminApi, canServiceKeyAccess } from "../../admin-access/policy"
import type { AdminAccess } from "../../../shared/admin-access"

const offer: Offer = {
  id: "p1", canonical: "p1", title: "Kettle", handle: "kettle", brand: "OWEG",
  sku: "001", variant: "v1", catalog_skus: null, stock: 2, managed: true,
  backorder: false, mrp: 1000, selling: 800, image: "https://giftvision.in/item.jpg",
}

test("shared public SKUs select the lowest available seller and preserve the correct image and variant", () => {
  const offers: Offer[] = [
    offer,
    { ...offer, variant: "v2", id: "p2", sku: "OWEG-OFFER-1", catalog_skus: { "OWEG-OFFER-1": "001" },
      selling: 650, image: "https://giftvision.in/variant.jpg" },
    { ...offer, variant: "v3", stock: 0, selling: 450 },
    { ...offer, variant: "v4", sku: "002", stock: 0, backorder: true },
  ]
  const rows = catalogueRows(offers, "https://oweg.in")
  assert.equal(rows.length, 2)
  assert.equal(rows[0].sku, "001")
  assert.equal(rows[0].price, 650)
  assert.equal(rows[0].image, offers[1].image)
  assert.equal(rows[0].link, "https://oweg.in/productDetail/kettle?offer=v2")
  assert.equal(rows[1].available, false)
})

test("filters use stable order and parameterized values; unknown filters fail closed", () => {
  const filters = parseProductFilters({ tag_id: ["b", "a", "a"], q: "a%_b" })
  assert.deepEqual(filters.tag_id, ["a","b"])
  const query = catalogueQuery(filters)
  assert.ok(!query.sql.includes("a%_b"))
  assert.ok(query.values.includes("%a\\%\\_b%"))
  assert.throws(() => parseProductFilters({ vendor_id: "v1" }))
  assert.throws(() => parseProductFilters({ created_at: { $gte: "invalid" } }))
})

test("only catalogue admins can request or download reports", () => {
  const account: AdminAccess = { user_id: "admin", kind: "subadmin", active: true,
    role_id: "r", role_name: "Catalogue", responsibilities: "", permissions: ["catalog.products"] }
  const path = "/admin/product-exports/123"
  assert.ok(canAccessAdminApi(account,"GET",path))
  assert.ok(canAccessAdminApi(account,"POST","/admin/product-exports"))
  assert.equal(canAccessAdminApi({ ...account, permissions: ["vendors"] },"GET",path), false)
  assert.equal(canAccessAdminApi({ ...account, active: false },"GET",path), false)
  assert.equal(canServiceKeyAccess("GET",path), false)
})

test("image inputs are restricted to approved HTTPS origins and never include signed query strings", () => {
  assert.equal(allowedImage(offer.image!), offer.image)
  for (const url of ["http://giftvision.in/x", "https://giftvision.in.invalid/x",
    "https://giftvision.in@127.0.0.1/x", "https://giftvision.in/x?signature=value", "file:///x"]) {
    assert.equal(allowedImage(url), null)
  }
})

test("reopen the real XLSX and check embedded photos, links, prices, SKU text and missing images", async () => {
  const rows = catalogueRows([offer, { ...offer, sku: "002", variant: "v2", stock: 0 },
    { ...offer, sku: null, variant: "v3", image: null, title: "=1+1" }], "https://oweg.in")
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "green" } }).jpeg().toBuffer()
  const result = await makeWorkbook(rows, new Map([[offer.image!, image]]), new Date("2026-12-26T00:00Z"))
  assert.equal(result.missingImages, 1)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(result.bytes as unknown as ExcelJS.Buffer)
  const sheet = book.getWorksheet("Product prices")!
  assert.deepEqual(sheet.getRow(6).values.slice(2), ["Brand Name", "Thumbnail Image", "Product Image URL",
    "Product Name", "Product URL", "SKU", "MRP (₹)", "Website Selling Price (₹)"])
  assert.equal(sheet.getImages().length, 2)
  for (const [i, row] of rows.entries()) {
    const record = sheet.getRow(i + 7)
    assert.equal(record.getCell(4).hyperlink, row.image ?? undefined)
    assert.equal(record.getCell(5).value, row.title)
    assert.equal(record.getCell(6).hyperlink, row.link)
    assert.equal(record.getCell(7).value, row.sku)
    assert.equal(record.getCell(8).value, row.mrp)
    assert.equal(record.getCell(9).value, row.price)
    if (!row.available) assert.deepEqual(record.getCell(9).fill, { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF1CB" } })
  }
})
