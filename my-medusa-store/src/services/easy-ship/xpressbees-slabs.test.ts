import assert from "node:assert/strict"
import test from "node:test"
import { suitableXpressbeesRows, xpressbeesChargeableGrams } from "./xpressbees"

const slabs = [
  { id: "1", name: "Surface Xpressbees 0.5 K.G", min_weight: 500 },
  { id: "6", name: "Air Xpressbees 0.5 K.G", min_weight: 500 },
  { id: "12298", name: "Xpressbees 1 K.G", min_weight: 1000 },
  { id: "2", name: "Xpressbees 2 K.G", min_weight: 2000 },
  { id: "3", name: "Xpressbees 5 K.G", min_weight: 5000 },
  { id: "4", name: "Xpressbees 10 K.G", min_weight: 10000 },
]

function names(rows: { name: string }[]) {
  return rows.map((row) => row.name)
}

test("a 0.4 kg parcel keeps only the 0.5 kg Xpressbees slabs", () => {
  const grams = xpressbeesChargeableGrams({ weightKg: 0.4, length: 10, breadth: 10, height: 10 })
  assert.equal(grams, 400)
  assert.deepEqual(names(suitableXpressbeesRows(slabs, grams)), [
    "Surface Xpressbees 0.5 K.G",
    "Air Xpressbees 0.5 K.G",
  ])
})

test("volumetric weight above 0.5 kg keeps the 0.5 and 1 kg slabs", () => {
  const grams = xpressbeesChargeableGrams({ weightKg: 0.5, length: 15, breadth: 15, height: 15 })
  assert.equal(grams, 675)
  assert.deepEqual(names(suitableXpressbeesRows(slabs, grams)), [
    "Surface Xpressbees 0.5 K.G",
    "Air Xpressbees 0.5 K.G",
    "Xpressbees 1 K.G",
  ])
})

test("a 1.2 kg parcel keeps slabs up to 2 kg", () => {
  const grams = xpressbeesChargeableGrams({ weightKg: 1.2, length: 20, breadth: 15, height: 10 })
  assert.equal(grams, 1200)
  assert.deepEqual(names(suitableXpressbeesRows(slabs, grams)), [
    "Surface Xpressbees 0.5 K.G",
    "Air Xpressbees 0.5 K.G",
    "Xpressbees 1 K.G",
    "Xpressbees 2 K.G",
  ])
})

test("a reverse quote with one slab stays available", () => {
  const rows = [{ id: "8", name: "Express Reverse", min_weight: 500 }]
  assert.deepEqual(suitableXpressbeesRows(rows, 675), rows)
})
