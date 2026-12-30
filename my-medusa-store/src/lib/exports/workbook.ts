import ExcelJS from "exceljs"
import type { ProductRow } from "./catalogue"
import { allowedImage } from "./thumbnails"

const headers = ["Brand Name", "Thumbnail Image", "Product Image URL", "Product Name",
  "Product URL", "SKU", "MRP (₹)", "Website Selling Price (₹)"]
const green = "FF174D3A"
const font = { name: "Calibri", size: 10, color: { argb: "FF21392E" } }
const linkFont = { ...font, color: { argb: "FF17647D" }, underline: true }
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } })

export async function makeWorkbook(rows: ProductRow[], images: Map<string, Buffer>, at: Date) {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet("Product prices", { views: [{ state: "frozen", ySplit: 6 }] })
  for (const [index,width] of [2,19,13,58,60,52,34,16,26].entries()) sheet.getColumn(index + 1).width = width
  const date = at.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" })
  const amber = rows.filter(r => !r.available && r.price != null).length
  sheet.getCell("B2").value = "OWEG product catalogue"
  sheet.getCell("B2").font = { ...font, bold: true, size: 18, color: { argb: green } }
  sheet.getRow(2).height = 28
  sheet.getCell("B3").value = "Product prices"
  sheet.getCell("B3").font = { ...font, bold: true, color: { argb: green } }
  sheet.getCell("E3").value = `${date}  ·  ${rows.length.toLocaleString("en-IN")} catalogue entries  ·  Prices in Indian rupees`
  sheet.mergeCells("B5:I5")
  sheet.getCell("B5").value = `For shared SKUs, the price is the lowest available seller offer. Amber prices are listed prices for ${amber} out-of-stock entries.`
  sheet.getCell("B5").font = font
  sheet.getRow(5).height = 23
  sheet.getRow(6).height = 28
  sheet.getRow(6).values = [null, ...headers]
  for (let i = 2; i <= 9; i++) {
    const cell = sheet.getCell(6,i)
    cell.fill = fill(green)
    cell.font = { ...font, bold: true, color: { argb: "FFFFFFFF" } }
    cell.alignment = { vertical: "middle", horizontal: i >= 8 ? "right" : "left" }
  }
  sheet.autoFilter = `B6:I${6 + rows.length}`
  const imageIds = new Map<string, number>()
  let missingImages = 0
  for (const [index, entry] of rows.entries()) {
    const row = sheet.getRow(index + 7)
    const image = entry.image && images.get(entry.image)
    const url = entry.image && allowedImage(entry.image)
    row.height = 72
    row.values = [null, entry.brand, image ? null : "No image", url ? { text: url, hyperlink: url } : null,
      entry.title, { text: entry.link, hyperlink: entry.link }, entry.sku, entry.mrp, entry.price]
    for (let column = 2; column <= 9; column++) {
      const cell = row.getCell(column)
      cell.font = column === 4 || column === 6 ? linkFont : font
      cell.alignment = { vertical: "middle", horizontal: column >= 8 ? "right" : "left", wrapText: true }
      if (column >= 8) cell.numFmt = Number.isInteger(cell.value) ? '"₹"#,##0' : '"₹"#,##0.00'
    }
    row.getCell(7).numFmt = "@"
    if (entry.sku === "Missing") row.getCell(7).fill = fill("FFFFE4D9")
    if (entry.price != null && !entry.available) row.getCell(9).fill = fill("FFFFF1CB")
    row.getCell(9).font = { ...font, bold: true, color: { argb: entry.available ? green : "FF78520B" } }
    if (!image || !entry.image) {
      missingImages++
      continue
    }
    let id = imageIds.get(entry.image)
    if (id === undefined) {
      id = book.addImage({ base64: image.toString("base64"), extension: "jpeg" })
      imageIds.set(entry.image, id)
    }
    sheet.addImage(id, { tl: { col: 2, row: index + 6 }, ext: { width: 94, height: 94 }, editAs: "oneCell" })
  }
  const bytes = Buffer.from(await book.xlsx.writeBuffer())
  return { bytes, missingImages }
}
