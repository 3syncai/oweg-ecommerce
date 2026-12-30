import assert from "node:assert/strict"
import test from "node:test"
import { requestJson } from "./provider-http"

test("HTTP errors prefer provider errors over a generic Failure message", async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ message: "Failure", errors: "Insufficient wallet balance. Required: 46.02" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })) as typeof fetch
  try {
    await assert.rejects(
      () => requestJson("Shadowfax forward order", "https://example.test/orders"),
      /Insufficient wallet balance\. Required: 46\.02/
    )
  } finally {
    globalThis.fetch = original
  }
})

test("HTTP errors include Ekart description when message is only SWIFT_VALIDATION_EXCEPTION", async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        statusCode: 400,
        message: "SWIFT_VALIDATION_EXCEPTION",
        description: "Phone and Alternate Phone cannot be same",
      }),
      { status: 400, headers: { "content-type": "application/json" } }
    )) as typeof fetch
  try {
    await assert.rejects(
      () => requestJson("Ekart create shipment", "https://example.test/package/create"),
      /Phone and Alternate Phone cannot be same/
    )
  } finally {
    globalThis.fetch = original
  }
})

