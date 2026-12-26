import assert from "node:assert/strict"
import test from "node:test"
import { inQuietHours, secondsUntilQuietEnd } from "../service"

test("quiet hours wrap midnight", () => {
  assert.equal(inQuietHours(22, 8, 23), true)
  assert.equal(inQuietHours(22, 8, 3), true)
  assert.equal(inQuietHours(22, 8, 8), false)
  assert.equal(inQuietHours(22, 8, 15), false)
})

test("same-day and empty windows", () => {
  assert.equal(inQuietHours(13, 15, 14), true)
  assert.equal(inQuietHours(13, 15, 15), false)
  assert.equal(inQuietHours(5, 5, 5), false)
})

test("delay until quiet window ends", () => {
  // 18:00Z is 23:30 IST, window ends 08:00 IST => 8.5h
  assert.equal(secondsUntilQuietEnd(8, new Date("2026-01-01T18:00:00Z")), 8.5 * 3600)
})
