import assert from "node:assert/strict"
import test from "node:test"
import {
  fetchPackingLabel,
  PackingLabelError,
  resolveBookedPackingLabelProvider,
  resolvePackingLabelProvider,
} from "./packing-label"

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")

type Call = { url: string; init: RequestInit }

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function pdf() {
  return new Response(PDF, { status: 200, headers: { "content-type": "application/pdf" } })
}

function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  return run().finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

test("provider is taken from the booking platform", () => {
  assert.equal(resolvePackingLabelProvider("itl"), "itl")
  assert.equal(resolvePackingLabelProvider("shiprocket"), "shiprocket")
  assert.equal(resolvePackingLabelProvider("ekart"), "ekart")
  assert.equal(resolvePackingLabelProvider("Xpress Bees"), "xpressbees")
  assert.equal(resolvePackingLabelProvider("shadowfax"), "shadowfax")
  assert.equal(resolvePackingLabelProvider("dtdc"), "dtdc")
  assert.equal(resolvePackingLabelProvider("envia"), "envia")
  assert.equal(resolvePackingLabelProvider("velocity"), "velocity")
  assert.equal(resolveBookedPackingLabelProvider("shadowfax"), "shadowfax")
  assert.equal(resolveBookedPackingLabelProvider("xpressbees"), "xpressbees")
  assert.equal(resolveBookedPackingLabelProvider("ekart"), "ekart")
  assert.equal(resolveBookedPackingLabelProvider("", "ITL-123"), "itl")
  assert.throws(() => resolveBookedPackingLabelProvider("unknown-courier"), /not available/)
})

test("ITL label uses shipping/label.json and downloads the returned PDF", async () => {
  await withEnv({ ITL_ACCESS_TOKEN: "token", ITL_SECRET_KEY: "secret", ITL_STORE_API_BASE: undefined }, async () => {
    const mock = mockFetch((url) => {
      if (url === "https://my.ithinklogistics.com/api_v3/shipping/label.json") {
        return json({ status: "success", status_code: 200, file_name: "https://8.8.8.8/uploads/shipping/label.pdf" })
      }
      if (url === "https://8.8.8.8/uploads/shipping/label.pdf") return pdf()
      return new Response("missing", { status: 404 })
    })
    try {
      const result = await fetchPackingLabel({ provider: "itl", awb: "86210010463" })
      assert.equal(result.provider, "itl")
      assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
      const body = JSON.parse(String(mock.calls[0].init.body))
      assert.equal(body.data.awb_numbers, "86210010463")
      assert.equal(body.data.access_token, "token")
      assert.equal(body.data.page_size, "A4")
    } finally {
      mock.restore()
    }
  })
})

test("ITL 503 HTML response is reported as a label error", async () => {
  await withEnv({ ITL_ACCESS_TOKEN: "token", ITL_SECRET_KEY: "secret" }, async () => {
    const mock = mockFetch(() =>
      new Response("<html><head><title>503 Service Temporarily Unavailable</title></head></html>", { status: 503 })
    )
    try {
      await assert.rejects(
        fetchPackingLabel({ provider: "itl", awb: "86210010463" }),
        (error: unknown) => error instanceof PackingLabelError && /503 Service Temporarily Unavailable/.test(error.message)
      )
    } finally {
      mock.restore()
    }
  })
})

test("Shiprocket label is requested with the shipment id array", async () => {
  await withEnv({ SHIPROCKET_EMAIL: "a@example.com", SHIPROCKET_PASSWORD: "pw", SHIPROCKET_BASE_URL: undefined }, async () => {
    const mock = mockFetch((url, init) => {
      if (url.endsWith("/auth/login")) return json({ token: "sr-token" })
      if (url.endsWith("/courier/generate/label")) {
        assert.equal((init.headers as Record<string, string>).authorization, "Bearer sr-token")
        assert.deepEqual(JSON.parse(String(init.body)), { shipment_id: [16104408] })
        return json({ label_created: 1, label_url: "https://8.8.8.8/labels/shipping-label.pdf", not_created: [] })
      }
      if (url === "https://8.8.8.8/labels/shipping-label.pdf") return pdf()
      return new Response("missing", { status: 404 })
    })
    try {
      const result = await fetchPackingLabel({ provider: "shiprocket", awb: "1411232210", shipmentId: "16104408" })
      assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
    } finally {
      mock.restore()
    }
  })
})

test("Ekart label downloads the PDF returned by package/label", async () => {
  await withEnv(
    { EKART_CLIENT_ID: "client", EKART_USERNAME: "user", EKART_PASSWORD: "pw", EKART_BASE_URL: undefined },
    async () => {
      const mock = mockFetch((url, init) => {
        if (url === "https://app.elite.ekartlogistics.in/integrations/v2/auth/token/client") {
          return json({ access_token: "ek", token_type: "Bearer", expires_in: 3600 })
        }
        if (url === "https://app.elite.ekartlogistics.in/api/v1/package/label?json_only=false") {
          assert.equal((init.headers as Record<string, string>).authorization, "Bearer ek")
          assert.deepEqual(JSON.parse(String(init.body)), { ids: ["500999AT876841"] })
          return pdf()
        }
        return new Response("missing", { status: 404 })
      })
      try {
        const result = await fetchPackingLabel({ provider: "ekart", awb: "500999AT876841" })
        assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
      } finally {
        mock.restore()
      }
    }
  )
})

test("Shadowfax label uses generate_label", async () => {
  await withEnv({ SHADOWFAX_API_TOKEN: "sf", SHADOWFAX_BASE_URL: undefined, SHADOWFAX_MODE: undefined }, async () => {
    const mock = mockFetch((url, init) => {
      if (url === "https://dale.shadowfax.in/api/client/generate_label/") {
        assert.deepEqual(JSON.parse(String(init.body)), { awb_number: "SF123", file_type: "pdf" })
        return json({ message: "Success", data: { label_url: "https://8.8.8.8/SF123_label.pdf" } })
      }
      if (url === "https://8.8.8.8/SF123_label.pdf") return pdf()
      return new Response("missing", { status: 404 })
    })
    try {
      const result = await fetchPackingLabel({ provider: "shadowfax", awb: "SF123" })
      assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
    } finally {
      mock.restore()
    }
  })
})

test("DTDC label streams the PDF for the consignment", async () => {
  await withEnv({ DTDC_API_KEY: "key", DTDC_BASE_URL: "https://dtdcapi.shipsy.io" }, async () => {
    const mock = mockFetch((url, init) => {
      if (url.startsWith("https://dtdcapi.shipsy.io/api/customer/integration/consignment/shippinglabel/stream?")) {
        assert.match(url, /reference_number=D123/)
        assert.equal((init.headers as Record<string, string>)["api-key"], "key")
        return pdf()
      }
      return new Response("missing", { status: 404 })
    })
    try {
      const result = await fetchPackingLabel({ provider: "dtdc", awb: "D123" })
      assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
    } finally {
      mock.restore()
    }
  })
})

test("Xpressbees uses the label link saved when the shipment was booked", async () => {
  const mock = mockFetch((url) => {
    if (url === "https://8.8.8.8/labels/a.pdf") return pdf()
    return new Response("missing", { status: 404 })
  })
  try {
    const result = await fetchPackingLabel({
      provider: "xpressbees",
      awb: "14344940342223",
      storedLabelUrl: "https://8.8.8.8/labels/a.pdf",
      trackingUrl: "https://www.xpressbees.com/track?isawb=Yes&track=14344940342223",
    })
    assert.ok(result.pdf.includes(Buffer.from("%PDF-")))
    assert.equal(mock.calls.length, 1)
  } finally {
    mock.restore()
  }
})

test("a tracking page saved as label_url is not used as the packing label", async () => {
  const mock = mockFetch(() => new Response("missing", { status: 404 }))
  try {
    await assert.rejects(
      fetchPackingLabel({
        provider: "itl",
        awb: "ITL-DUMMY-123",
        storedLabelUrl: "https://www.ithinklogistics.com/track",
        trackingUrl: "https://www.ithinklogistics.com/track",
      }),
      /dummy mode/
    )
    assert.equal(mock.calls.length, 0)
  } finally {
    mock.restore()
  }
})

test("label links pointing at private addresses are rejected", async () => {
  await withEnv({ ITL_ACCESS_TOKEN: "token", ITL_SECRET_KEY: "secret" }, async () => {
    const mock = mockFetch((url) => {
      if (url.endsWith("/shipping/label.json")) {
        return json({ status: "success", file_name: "https://127.0.0.1/label.pdf" })
      }
      return pdf()
    })
    try {
      await assert.rejects(fetchPackingLabel({ provider: "itl", awb: "123" }), /unsupported label link/)
      assert.equal(mock.calls.length, 1)
    } finally {
      mock.restore()
    }
  })
})
