import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

/**
 * Download the courier packing label (shipping label PDF) for a booked Easy Ship
 * shipment from the platform that booked it.
 *
 * Provider label APIs:
 * - ITL:        POST https://my.ithinklogistics.com/api_v3/shipping/label.json
 * - Shiprocket: POST https://apiv2.shiprocket.in/v1/external/courier/generate/label
 * - Ekart:      POST https://app.elite.ekartlogistics.in/api/v1/package/label
 * - Shadowfax:  POST https://dale.shadowfax.in/api/client/generate_label/
 * - DTDC:       GET  {DTDC_BASE_URL}/api/customer/integration/consignment/shippinglabel/stream
 * - Velocity:   POST https://shazam.velocity.in/custom/api/v1/order-tracking (label_url)
 * - Xpressbees: POST https://shipment.xpressbees.com/api/shipments2/print_label, or label saved at booking
 * - Envia:      POST https://queries.envia.com/shipments/labels-bulk, or label saved at booking
 */

export type PackingLabelProvider =
  | "itl"
  | "shiprocket"
  | "ekart"
  | "envia"
  | "dtdc"
  | "shadowfax"
  | "velocity"
  | "xpressbees"

export type PackingLabelShipment = {
  provider: PackingLabelProvider
  awb: string
  shipmentId?: string | number | null
  orderId?: string | number | null
  /** Label link stored when the shipment was booked, if the provider returned one. */
  storedLabelUrl?: string | null
  trackingUrl?: string | null
}

export type PackingLabelResult = {
  pdf: Buffer
  provider: PackingLabelProvider
}

export class PackingLabelError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.name = "PackingLabelError"
    this.status = status
  }
}

const PROVIDER_NAMES: Record<PackingLabelProvider, string> = {
  itl: "ITL",
  shiprocket: "Shiprocket",
  ekart: "Ekart",
  envia: "Envia",
  dtdc: "DTDC",
  shadowfax: "Shadowfax",
  velocity: "Velocity",
  xpressbees: "Xpressbees",
}

const ALIASES: Record<string, PackingLabelProvider> = {
  itl: "itl",
  ithink: "itl",
  ithinklogistics: "itl",
  shiprocket: "shiprocket",
  ekart: "ekart",
  envia: "envia",
  dtdc: "dtdc",
  shadowfax: "shadowfax",
  "shadow fax": "shadowfax",
  "shadow-fax": "shadowfax",
  sfx: "shadowfax",
  velocity: "velocity",
  xpressbees: "xpressbees",
  xpress_bees: "xpressbees",
  "xpress-bees": "xpressbees",
  "xpress bees": "xpressbees",
  xb: "xpressbees",
}

const REQUEST_TIMEOUT_MS = 30_000
const MAX_PDF_BYTES = 20 * 1024 * 1024

function text(value: unknown, fallback = ""): string {
  if (value == null) return fallback
  const valueText = String(value).trim()
  return valueText || fallback
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "")
}

export function packingLabelProviderName(provider: PackingLabelProvider) {
  return PROVIDER_NAMES[provider]
}

export function resolvePackingLabelProvider(value: unknown): PackingLabelProvider {
  const raw = text(value).toLowerCase()
  if (raw && ALIASES[raw]) return ALIASES[raw]
  const configured = text(process.env.EASY_SHIP_PROVIDER, "itl").toLowerCase()
  return ALIASES[configured] || "itl"
}

/** Use the courier that booked the packet. Do not fall back to ITL for another provider. */
export function resolveBookedPackingLabelProvider(
  value: unknown,
  awb?: unknown
): PackingLabelProvider {
  const raw = text(value).toLowerCase()
  if (raw) {
    if (ALIASES[raw]) return ALIASES[raw]
    throw new PackingLabelError(`Packing label is not available for courier "${raw}"`, 409)
  }
  if (/^ITL-/i.test(text(awb))) return "itl"
  return resolvePackingLabelProvider(value)
}

function isPdf(buffer: Buffer) {
  return buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))
}

function pdfFromBase64(value: unknown): Buffer | null {
  const raw = text(value).replace(/^data:application\/pdf;base64,/i, "")
  if (!raw || raw.length < 32 || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) return null
  const buffer = Buffer.from(raw, "base64")
  return isPdf(buffer) ? buffer : null
}

async function readLimited(response: Response): Promise<Buffer> {
  const length = Number(response.headers.get("content-length") || 0)
  if (length > MAX_PDF_BYTES) throw new PackingLabelError("The packing label file is too large to download")
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > MAX_PDF_BYTES) throw new PackingLabelError("The packing label file is too large to download")
  return buffer
}

async function fetchWithTimeout(url: string, init: RequestInit = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error: any) {
    if (error?.name === "AbortError") throw new PackingLabelError("The courier platform did not respond in time. Try again.")
    throw new PackingLabelError(`Could not reach the courier platform: ${text(error?.message, "network error")}`)
  } finally {
    clearTimeout(timer)
  }
}

function responseMessage(body: Buffer, fallback: string) {
  const raw = body.toString("utf8").slice(0, 2000)
  try {
    const json = JSON.parse(raw)
    const message =
      json?.message ||
      json?.html_message ||
      json?.error?.message ||
      (typeof json?.error === "string" ? json.error : "") ||
      json?.data?.message ||
      json?.response
    if (message) return String(message).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300)
  } catch {
    /* HTML or plain text */
  }
  const title = /<title>([^<]+)<\/title>/i.exec(raw)?.[1]
  if (title) return title.trim()
  return fallback
}

async function requestJson(label: string, url: string, init: RequestInit = {}): Promise<any> {
  const response = await fetchWithTimeout(url, init)
  const body = await readLimited(response)
  let json: any = null
  try {
    json = body.length ? JSON.parse(body.toString("utf8")) : null
  } catch {
    throw new PackingLabelError(
      `${label} returned an unexpected response (HTTP ${response.status}): ${responseMessage(body, "non-JSON response")}`
    )
  }
  if (!response.ok) {
    throw new PackingLabelError(`${label} failed (HTTP ${response.status}): ${responseMessage(body, "request rejected")}`)
  }
  return json
}

function isPrivateAddress(address: string) {
  if (address.includes(":")) {
    const lower = address.toLowerCase()
    if (lower === "::1" || lower === "::") return true
    if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80")) return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const parts = address.split(".").map(Number)
  if (parts.length !== 4) return true
  const [a, b] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

async function assertPublicUrl(rawUrl: string) {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new PackingLabelError("The courier platform returned an invalid label link")
  }
  if (url.protocol === "http:") url.protocol = "https:"
  if (url.protocol !== "https:") throw new PackingLabelError("The courier platform returned an unsupported label link")
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new PackingLabelError("The courier platform returned an unsupported label link")
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new PackingLabelError("The courier platform returned an unsupported label link")
  } else {
    try {
      const addresses = await lookup(host, { all: true })
      if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
        throw new PackingLabelError("The courier platform returned an unsupported label link")
      }
    } catch (error) {
      if (error instanceof PackingLabelError) throw error
      throw new PackingLabelError("Could not reach the packing label file")
    }
  }
  return url.toString()
}

async function downloadPdf(rawUrl: string, label: string, headers: Record<string, string> = {}) {
  let url = await assertPublicUrl(rawUrl)
  for (let redirects = 0; redirects < 5; redirects++) {
    const response = await fetchWithTimeout(url, { headers: { accept: "application/pdf,*/*", ...headers }, redirect: "manual" })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      if (!location) throw new PackingLabelError(`${label} label download was redirected without a destination`)
      url = await assertPublicUrl(new URL(location, url).toString())
      continue
    }
    const body = await readLimited(response)
    if (!response.ok) {
      throw new PackingLabelError(`${label} label download failed (HTTP ${response.status}): ${responseMessage(body, "file unavailable")}`)
    }
    if (!isPdf(body)) {
      throw new PackingLabelError(`${label} did not return a packing label PDF`)
    }
    return body
  }
  throw new PackingLabelError(`${label} label download was redirected too many times`)
}

function looksLikePdfLink(url: string, trackingUrl?: string | null) {
  const value = text(url)
  if (!/^https?:\/\//i.test(value)) return false
  if (trackingUrl && value === text(trackingUrl)) return false
  if (/\/track(ing)?([/?#-]|$)|track-order|tracking\.asp|rastreo/i.test(value)) return false
  return true
}

async function storedLabel(shipment: PackingLabelShipment, label: string) {
  const url = text(shipment.storedLabelUrl)
  if (!url || !looksLikePdfLink(url, shipment.trackingUrl)) return null
  try {
    return await downloadPdf(url, label)
  } catch {
    return null
  }
}

function findUrl(value: any, keys: string[]): string {
  if (!value || typeof value !== "object") return ""
  for (const key of keys) {
    const candidate = value[key]
    if (typeof candidate === "string" && /^https?:\/\//i.test(candidate.trim())) return candidate.trim()
  }
  return ""
}

function requireEnv(names: string[], provider: string) {
  const missing = names.filter((name) => !text(process.env[name]))
  if (missing.length) {
    throw new PackingLabelError(`${provider} is not configured for packing labels (${missing.join(", ")})`, 503)
  }
}

/* ---------------------------------- ITL ---------------------------------- */

async function itlLabel(shipment: PackingLabelShipment) {
  if (/^ITL-DUMMY-/i.test(shipment.awb)) {
    throw new PackingLabelError("This shipment was booked in ITL dummy mode, so ITL has no packing label for it", 409)
  }
  requireEnv(["ITL_ACCESS_TOKEN", "ITL_SECRET_KEY"], "ITL")
  const base = trimSlash(text(process.env.ITL_STORE_API_BASE, "https://my.ithinklogistics.com/api_v3"))
  const json = await requestJson("ITL label", `${base}/shipping/label.json`, {
    method: "POST",
    headers: { "content-type": "application/json", "cache-control": "no-cache" },
    body: JSON.stringify({
      data: {
        access_token: text(process.env.ITL_ACCESS_TOKEN),
        secret_key: text(process.env.ITL_SECRET_KEY),
        awb_numbers: shipment.awb,
        page_size: text(process.env.ITL_LABEL_PAGE_SIZE, "A4"),
        display_cod_prepaid: "",
        display_shipper_mobile: "",
        display_shipper_address: "",
      },
    }),
  })
  const status = text(json?.status).toLowerCase()
  if (status && status !== "success" && status !== "ok") {
    throw new PackingLabelError(`ITL label failed: ${text(json?.html_message || json?.message, "request rejected").replace(/<[^>]+>/g, " ").trim()}`)
  }
  const url = text(json?.file_name || json?.data?.file_name)
  if (!url) throw new PackingLabelError("ITL did not return a packing label for this AWB")
  return downloadPdf(url, "ITL")
}

/* ------------------------------- Shiprocket ------------------------------- */

let shiprocketToken: { token: string; expiresAt: number } | null = null

async function shiprocketAuth() {
  if (shiprocketToken && shiprocketToken.expiresAt > Date.now() + 60_000) return shiprocketToken.token
  requireEnv(["SHIPROCKET_EMAIL", "SHIPROCKET_PASSWORD"], "Shiprocket")
  const base = trimSlash(text(process.env.SHIPROCKET_BASE_URL, "https://apiv2.shiprocket.in/v1/external"))
  const json = await requestJson("Shiprocket login", `${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.SHIPROCKET_EMAIL, password: process.env.SHIPROCKET_PASSWORD }),
  })
  if (!json?.token) throw new PackingLabelError("Shiprocket login did not return a token")
  shiprocketToken = { token: String(json.token), expiresAt: Date.now() + 50 * 60 * 1000 }
  return shiprocketToken.token
}

async function shiprocketLabel(shipment: PackingLabelShipment) {
  const shipmentId = text(shipment.shipmentId)
  if (!shipmentId || !/^\d+$/.test(shipmentId)) {
    throw new PackingLabelError("Shiprocket shipment id is missing for this order, so its label cannot be requested", 409)
  }
  const base = trimSlash(text(process.env.SHIPROCKET_BASE_URL, "https://apiv2.shiprocket.in/v1/external"))
  const token = await shiprocketAuth()
  const json = await requestJson("Shiprocket label", `${base}/courier/generate/label`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ shipment_id: [Number(shipmentId)] }),
  })
  const url = text(json?.label_url)
  if (!url || Number(json?.label_created) === 0) {
    throw new PackingLabelError(`Shiprocket did not create a packing label: ${text(json?.response, "no label returned")}`)
  }
  return downloadPdf(url, "Shiprocket")
}

/* --------------------------------- Ekart --------------------------------- */

let ekartToken: { token: string; expiresAt: number; key: string } | null = null

async function ekartAuth(base: string) {
  requireEnv(["EKART_CLIENT_ID", "EKART_USERNAME", "EKART_PASSWORD"], "Ekart")
  const clientId = text(process.env.EKART_CLIENT_ID)
  const key = `${base}|${clientId}|${text(process.env.EKART_USERNAME)}`
  if (ekartToken && ekartToken.key === key && ekartToken.expiresAt > Date.now() + 60_000) return ekartToken.token
  const json = await requestJson("Ekart authentication", `${base}/integrations/v2/auth/token/${encodeURIComponent(clientId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: process.env.EKART_USERNAME, password: process.env.EKART_PASSWORD }),
  })
  if (!json?.access_token) throw new PackingLabelError("Ekart authentication did not return an access token")
  const expiresIn = Number(json.expires_in)
  ekartToken = {
    token: `${text(json.token_type, "Bearer")} ${json.access_token}`,
    expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
    key,
  }
  return ekartToken.token
}

async function ekartLabel(shipment: PackingLabelShipment) {
  const base = trimSlash(text(process.env.EKART_BASE_URL, "https://app.elite.ekartlogistics.in"))
  const authorization = await ekartAuth(base)
  const response = await fetchWithTimeout(`${base}/api/v1/package/label?json_only=false`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/pdf, application/octet-stream, application/json",
      authorization,
    },
    body: JSON.stringify({ ids: [shipment.awb] }),
  })
  const body = await readLimited(response)
  if (!response.ok) {
    throw new PackingLabelError(`Ekart label failed (HTTP ${response.status}): ${responseMessage(body, "request rejected")}`)
  }
  if (isPdf(body)) return body
  try {
    const json = JSON.parse(body.toString("utf8"))
    const encoded = pdfFromBase64(json?.data || json?.label || json?.pdf)
    if (encoded) return encoded
    const url = findUrl(json, ["label_url", "url", "file_name"]) || findUrl(json?.data, ["label_url", "url"])
    if (url) return downloadPdf(url, "Ekart")
  } catch {
    /* not JSON */
  }
  throw new PackingLabelError("Ekart did not return a packing label PDF for this AWB")
}

/* -------------------------------- Shadowfax ------------------------------ */

async function shadowfaxLabel(shipment: PackingLabelShipment) {
  const token = text(process.env.SHADOWFAX_API_TOKEN || process.env.SHADOWFAX_TOKEN || process.env.SHADOWFAX_API_KEY)
  if (!token) throw new PackingLabelError("Shadowfax is not configured for packing labels (SHADOWFAX_API_TOKEN)", 503)
  const sandbox = /^(test|sandbox|staging|dummy)$/i.test(text(process.env.SHADOWFAX_MODE))
  const base = trimSlash(text(process.env.SHADOWFAX_BASE_URL, sandbox ? "https://dale.staging.shadowfax.in/api" : "https://dale.shadowfax.in/api"))
  const prefix = process.env.SHADOWFAX_AUTH_PREFIX ?? "Token"
  const json = await requestJson("Shadowfax label", `${base}/client/generate_label/`, {
    method: "POST",
    headers: {
      authorization: prefix ? `${prefix} ${token}` : token,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ awb_number: shipment.awb, file_type: "pdf" }),
  })
  if (/^failure$/i.test(text(json?.message))) {
    throw new PackingLabelError(`Shadowfax label failed: ${text(json?.errors || json?.message, "request rejected")}`)
  }
  const url = text(json?.data?.label_url || json?.label_url)
  if (!url) throw new PackingLabelError("Shadowfax did not return a packing label for this AWB")
  return downloadPdf(url, "Shadowfax")
}

/* ---------------------------------- DTDC --------------------------------- */

async function dtdcLabel(shipment: PackingLabelShipment) {
  requireEnv(["DTDC_API_KEY"], "DTDC")
  const base = trimSlash(text(process.env.DTDC_BASE_URL, "https://dtdcapi.shipsy.io"))
  const query = new URLSearchParams({
    reference_number: shipment.awb,
    labelCode: text(process.env.DTDC_LABEL_CODE, "SHIP_LABEL_4X6"),
  })
  const response = await fetchWithTimeout(
    `${base}/api/customer/integration/consignment/shippinglabel/stream?${query.toString()}`,
    {
      headers: {
        "api-key": text(process.env.DTDC_API_KEY),
        accept: "application/pdf, application/octet-stream, application/json",
      },
    }
  )
  const body = await readLimited(response)
  if (!response.ok) {
    throw new PackingLabelError(`DTDC label failed (HTTP ${response.status}): ${responseMessage(body, "request rejected")}`)
  }
  if (isPdf(body)) return body
  try {
    const json = JSON.parse(body.toString("utf8"))
    const encoded = pdfFromBase64(json?.data || json?.label)
    if (encoded) return encoded
    const url = findUrl(json, ["label_url", "url"])
    if (url) return downloadPdf(url, "DTDC")
  } catch {
    /* not JSON */
  }
  throw new PackingLabelError("DTDC did not return a packing label PDF for this AWB")
}

/* -------------------------------- Velocity ------------------------------- */

async function velocityLabel(shipment: PackingLabelShipment) {
  const stored = await storedLabel(shipment, "Velocity")
  if (!text(process.env.VELOCITY_API_TOKEN)) {
    if (stored) return stored
    requireEnv(["VELOCITY_API_TOKEN"], "Velocity")
  }
  const base = trimSlash(text(process.env.VELOCITY_BASE_URL, "https://shazam.velocity.in"))
  try {
    const json = await requestJson("Velocity tracking", `${base}/custom/api/v1/order-tracking`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${text(process.env.VELOCITY_API_TOKEN)}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ awbs: [shipment.awb] }),
    })
    const entry = json?.result?.[shipment.awb] || (json?.result && typeof json.result === "object" ? Object.values(json.result)[0] : null)
    const tracking = (entry as any)?.tracking_data
    const rows = Array.isArray(tracking?.shipment_track) ? tracking.shipment_track : []
    const url =
      text(tracking?.label_url) ||
      text(rows.find((row: any) => text(row?.label_url))?.label_url) ||
      text((entry as any)?.label_url)
    if (url) return await downloadPdf(url, "Velocity")
  } catch (error) {
    if (stored) return stored
    throw error
  }
  if (stored) return stored
  throw new PackingLabelError("Velocity has not generated a packing label for this AWB yet")
}

/* ------------------------------- Xpressbees ------------------------------ */

async function xpressbeesAuth(base: string) {
  const fixed = text(process.env.XPRESSBEES_API_TOKEN)
  if (fixed) return fixed
  requireEnv(["XPRESSBEES_EMAIL", "XPRESSBEES_PASSWORD"], "Xpressbees")
  const json = await requestJson("Xpressbees login", `${base}/users/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ email: process.env.XPRESSBEES_EMAIL, password: process.env.XPRESSBEES_PASSWORD }),
  })
  const token = typeof json?.data === "string" ? json.data : text(json?.data?.token || json?.token)
  if (!token) throw new PackingLabelError("Xpressbees login did not return a token")
  return token
}

async function xpressbeesLabel(shipment: PackingLabelShipment) {
  const stored = await storedLabel(shipment, "Xpressbees")
  if (stored) return stored

  const staging = /^(test|sandbox|staging|dummy)$/i.test(text(process.env.XPRESSBEES_MODE))
  const base = trimSlash(
    text(process.env.XPRESSBEES_BASE_URL, staging ? "https://shipment-staging.xpressbees.com/api" : "https://shipment.xpressbees.com/api")
  )
  const token = await xpressbeesAuth(base)
  const response = await fetchWithTimeout(`${base}/shipments2/print_label`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, application/pdf",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ awb: shipment.awb, awb_numbers: [shipment.awb], format: "PDF", page_size: "4x6" }),
  })
  const body = await readLimited(response)
  if (isPdf(body)) return body
  let json: any = null
  try {
    json = JSON.parse(body.toString("utf8"))
  } catch {
    /* not JSON */
  }
  if (!response.ok || json?.status === false) {
    throw new PackingLabelError(`Xpressbees label failed (HTTP ${response.status}): ${responseMessage(body, "request rejected")}`)
  }
  const encoded = pdfFromBase64(json?.data?.label_base64 || json?.data?.base64 || (typeof json?.data === "string" ? json.data : ""))
  if (encoded) return encoded
  const url =
    (typeof json?.data === "string" && /^https?:\/\//i.test(json.data) ? json.data : "") ||
    findUrl(json?.data, ["label_url", "url", "label"]) ||
    findUrl(json, ["label_url", "url", "label"])
  if (!url) throw new PackingLabelError("Xpressbees did not return a packing label for this AWB")
  return downloadPdf(url, "Xpressbees")
}

/* --------------------------------- Envia --------------------------------- */

async function enviaLabel(shipment: PackingLabelShipment) {
  const stored = await storedLabel(shipment, "Envia")
  if (stored) return stored

  const token = text(process.env.ENVIA_API_TOKEN || process.env.ENVIA_TOKEN)
  if (!token) throw new PackingLabelError("Envia is not configured for packing labels (ENVIA_API_TOKEN)", 503)
  const sandbox = /^(test|sandbox|dummy)$/i.test(text(process.env.ENVIA_MODE))
  const base = trimSlash(text(process.env.ENVIA_QUERIES_URL, sandbox ? "https://queries.test.envia.com" : "https://queries.envia.com"))
  const shipmentId = text(shipment.shipmentId)
  if (!shipmentId) throw new PackingLabelError("Envia shipment id is missing, so its label cannot be requested", 409)

  const response = await fetchWithTimeout(`${base}/shipments/labels-bulk`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/pdf",
    },
    body: JSON.stringify({ shipments: [/^\d+$/.test(shipmentId) ? Number(shipmentId) : shipmentId] }),
  })
  const body = await readLimited(response)
  if (!response.ok) {
    throw new PackingLabelError(`Envia label failed (HTTP ${response.status}): ${responseMessage(body, "request rejected")}`)
  }
  if (isPdf(body)) return body
  try {
    const json = JSON.parse(body.toString("utf8"))
    const url = findUrl(json, ["url", "label", "label_url"]) || findUrl(json?.data, ["url", "label", "label_url"])
    if (url) return downloadPdf(url, "Envia")
  } catch {
    /* not JSON */
  }
  throw new PackingLabelError("Envia did not return a packing label PDF for this shipment")
}

export async function fetchPackingLabel(shipment: PackingLabelShipment): Promise<PackingLabelResult> {
  const awb = text(shipment.awb)
  if (!awb) throw new PackingLabelError("This order has no AWB yet, so the packing label is not available", 409)
  const input = { ...shipment, awb }

  let pdf: Buffer
  switch (shipment.provider) {
    case "shiprocket":
      pdf = await shiprocketLabel(input)
      break
    case "ekart":
      pdf = await ekartLabel(input)
      break
    case "shadowfax":
      pdf = await shadowfaxLabel(input)
      break
    case "dtdc":
      pdf = await dtdcLabel(input)
      break
    case "velocity":
      pdf = await velocityLabel(input)
      break
    case "xpressbees":
      pdf = await xpressbeesLabel(input)
      break
    case "envia":
      pdf = await enviaLabel(input)
      break
    case "itl":
    default:
      pdf = await itlLabel(input)
  }
  return { pdf, provider: shipment.provider }
}
