import type { EasyShipCourier, EasyShipProviderName } from "./types"

export const EASY_SHIP_PROVIDER_NAMES = ["itl", "shiprocket", "ekart", "xpressbees", "shadowfax", "velocity"] as const

export function isEasyShipProviderName(value: unknown): value is EasyShipProviderName {
  return typeof value === "string" && (EASY_SHIP_PROVIDER_NAMES as readonly string[]).includes(value)
}

export function parseEasyShipProviderName(value: unknown): EasyShipProviderName | undefined {
  if (value == null || value === "") return undefined
  const name = String(value).trim().toLowerCase()
  if (name === "xpress bees" || name === "xpress-bees" || name === "xb") return "xpressbees"
  if (name === "shadow fax" || name === "shadow-fax" || name === "sfx") return "shadowfax"
  return isEasyShipProviderName(name) ? name : undefined
}

export function stableProviderCourierId(provider: string, key: string): number {
  const input = `${provider}:${key}`.toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return 100000 + ((hash >>> 0) % 800000000)
}

export function money(value: unknown): number | null {
  if (value == null || value === "") return null
  const n = typeof value === "number" ? value : Number(String(value).replace(/[^\d.-]/g, ""))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

export function positive(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function phone10(value: unknown): string {
  const digits = String(value || "").replace(/\D/g, "")
  return digits.length >= 10 ? digits.slice(-10) : digits
}

export function pin(value: unknown): string {
  return String(value || "").replace(/\D/g, "").slice(0, 6)
}

export function text(value: unknown, fallback = ""): string {
  const s = String(value ?? "").trim()
  return s || fallback
}

function flattenError(value: unknown): string {
  if (value == null || value === "") return ""
  if (typeof value === "string") return value.trim()
  if (Array.isArray(value)) return value.map(flattenError).filter(Boolean).join("; ")
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => {
        const detail = flattenError(item)
        return detail ? `${key}: ${detail}` : ""
      })
      .filter(Boolean)
      .join("; ")
  }
  return String(value)
}

export async function requestJson(
  label: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = 25000
): Promise<any> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const raw = await response.text()
    let body: any = null
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      if (!response.ok) {
        throw new Error(`${label} failed (HTTP ${response.status}): ${raw.slice(0, 200) || "non-JSON response"}`)
      }
      throw new Error(`${label} returned a non-JSON response (HTTP ${response.status})`)
    }
    if (!response.ok) {
      const errors =
        flattenError(body?.errors) ||
        flattenError(body?.error) ||
        flattenError(body?.meta?.details)
      const message =
        body?.message ||
        body?.meta?.message ||
        body?.error?.message ||
        body?.description ||
        body?.remark ||
        (typeof body?.error === "string" ? body.error : "") ||
        raw.slice(0, 200)
      const description = flattenError(body?.description)
      let detail =
        errors && (!message || /^failure$/i.test(String(message).trim()) || message === errors)
          ? errors
          : errors && message
            ? `${message}: ${errors}`
            : message
      if (description && !String(detail || "").includes(description)) {
        detail = detail ? `${detail}: ${description}` : description
      }
      throw new Error(`${label} failed (HTTP ${response.status}): ${detail || "request rejected"}`)
    }
    return body
  } catch (error: any) {
    if (error?.name === "AbortError") throw new Error(`${label} timed out`)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function courierBase(partial: Partial<EasyShipCourier> & Pick<EasyShipCourier, "courier_id" | "courier_name">): EasyShipCourier {
  return {
    rate: null,
    etd: null,
    freight_charge: null,
    rto_charges: null,
    cod_charges: null,
    charge_weight: null,
    cod: false,
    is_surface: false,
    rating: null,
    ...partial,
  }
}

export type ShipmentAddress = {
  name: string
  phone: string
  email: string
  address: string
  address2: string
  city: string
  state: string
  country: string
  pincode: string
}

export function addressFrom(fields: {
  name?: unknown
  phone?: unknown
  email?: unknown
  address?: unknown
  address2?: unknown
  city?: unknown
  state?: unknown
  country?: unknown
  pincode?: unknown
}): ShipmentAddress {
  return {
    name: text(fields.name, "Customer"),
    phone: phone10(fields.phone),
    email: text(fields.email),
    address: text(fields.address),
    address2: text(fields.address2),
    city: text(fields.city),
    state: text(fields.state),
    country: text(fields.country, "India"),
    pincode: pin(fields.pincode),
  }
}

/** Forward payload uses Shiprocket-style customer fields and pickup_address for the vendor. */
export function forwardAddresses(payload: Record<string, unknown>): { origin: ShipmentAddress; destination: ShipmentAddress } {
  const pickup = (payload.pickup_address || {}) as Record<string, unknown>
  return {
    origin: addressFrom({
      name: pickup.name || pickup.vendor_name,
      phone: pickup.phone,
      email: pickup.email,
      address: pickup.address,
      address2: pickup.address_2,
      city: pickup.city,
      state: pickup.state,
      country: pickup.country,
      pincode: pickup.pin_code || payload.pickup_pin_code,
    }),
    destination: addressFrom({
      name: payload.billing_customer_name || payload.shipping_customer_name,
      phone: payload.billing_phone || payload.shipping_phone,
      email: payload.billing_email,
      address: payload.billing_address || payload.shipping_address,
      address2: payload.billing_address_2 || payload.shipping_address_2,
      city: payload.billing_city || payload.shipping_city,
      state: payload.billing_state || payload.shipping_state,
      country: payload.billing_country || payload.shipping_country,
      pincode: payload.billing_pincode || payload.shipping_pincode,
    }),
  }
}

/** Reverse payload: customer is pickup_*, vendor destination is shipping_*. */
export function reverseAddresses(payload: Record<string, unknown>): { customer: ShipmentAddress; vendor: ShipmentAddress } {
  return {
    customer: addressFrom({
      name: payload.pickup_customer_name,
      phone: payload.pickup_phone,
      email: payload.pickup_email,
      address: payload.pickup_address,
      address2: payload.pickup_address_2,
      city: payload.pickup_city,
      state: payload.pickup_state,
      country: payload.pickup_country,
      pincode: payload.pickup_pincode,
    }),
    vendor: addressFrom({
      name: payload.shipping_customer_name,
      phone: payload.shipping_phone,
      email: payload.shipping_email,
      address: payload.shipping_address,
      address2: payload.shipping_address_2,
      city: payload.shipping_city,
      state: payload.shipping_state,
      country: payload.shipping_country,
      pincode: payload.shipping_pincode,
    }),
  }
}

export function packageOf(payload: Record<string, unknown>) {
  return {
    weight: positive(payload.weight, 0.5),
    length: positive(payload.length, 10),
    breadth: positive(payload.breadth, 10),
    height: positive(payload.height, 10),
  }
}

export function itemsOf(payload: Record<string, unknown>) {
  const items = Array.isArray(payload.order_items) ? (payload.order_items as any[]) : []
  return items.map((item) => ({
    name: text(item?.name, "Item"),
    sku: text(item?.sku, "SKU"),
    quantity: Math.max(1, Math.round(positive(item?.units ?? item?.quantity, 1))),
    price: Math.max(0, Number(item?.selling_price ?? item?.price) || 0),
  }))
}

export function orderValue(payload: Record<string, unknown>): number {
  const subtotal = Number(payload.sub_total)
  if (Number.isFinite(subtotal) && subtotal > 0) return subtotal
  const total = itemsOf(payload).reduce((sum, item) => sum + item.price * item.quantity, 0)
  return total > 0 ? total : 1
}

export function isCodPayment(payload: Record<string, unknown>): boolean {
  return /cod/i.test(String(payload.payment_method || ""))
}

const STATE_CODES: Record<string, string> = {
  "andhra pradesh": "AP",
  "arunachal pradesh": "AR",
  assam: "AS",
  bihar: "BR",
  chhattisgarh: "CG",
  goa: "GA",
  gujarat: "GJ",
  haryana: "HR",
  "himachal pradesh": "HP",
  jharkhand: "JH",
  karnataka: "KA",
  kerala: "KL",
  "madhya pradesh": "MP",
  maharashtra: "MH",
  manipur: "MN",
  meghalaya: "ML",
  mizoram: "MZ",
  nagaland: "NL",
  odisha: "OR",
  orissa: "OR",
  punjab: "PB",
  rajasthan: "RJ",
  sikkim: "SK",
  "tamil nadu": "TN",
  telangana: "TS",
  tripura: "TR",
  "uttar pradesh": "UP",
  uttarakhand: "UK",
  uttaranchal: "UK",
  "west bengal": "WB",
  delhi: "DL",
  "nct of delhi": "DL",
  "new delhi": "DL",
  "jammu and kashmir": "JK",
  "jammu & kashmir": "JK",
  ladakh: "LA",
  puducherry: "PY",
  pondicherry: "PY",
  chandigarh: "CH",
  "andaman and nicobar islands": "AN",
  "dadra and nagar haveli and daman and diu": "DN",
  "dadra and nagar haveli": "DN",
  "daman and diu": "DD",
  lakshadweep: "LD",
}

export function indianStateCode(state: string): string {
  const raw = state.trim()
  if (/^[a-z]{2}$/i.test(raw)) return raw.toUpperCase()
  return STATE_CODES[raw.toLowerCase()] || raw
}

export function houseNumber(address: string): string {
  const match = address.match(/\b\d+[a-zA-Z]?\b/)
  return match ? match[0] : "1"
}
