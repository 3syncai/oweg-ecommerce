import type {
  EasyShipCourier,
  EasyShipCreateResult,
  EasyShipPickupAddress,
  EasyShipProvider,
  EasyShipServiceabilityInput,
} from "./types"
import {
  courierBase,
  forwardAddresses,
  isCodPayment,
  itemsOf,
  money,
  orderValue,
  packageOf,
  phone10,
  pin,
  positive,
  requestJson,
  reverseAddresses,
  stableProviderCourierId,
  text,
  type ShipmentAddress,
} from "./provider-http"

type SupplyChain = "regular" | "surface"

function sandbox() {
  return /^(test|sandbox|staging|dummy)$/i.test(text(process.env.SHADOWFAX_MODE))
}

function baseUrl() {
  const fallback = sandbox() ? "https://dale.staging.shadowfax.in/api" : "https://dale.shadowfax.in/api"
  return String(process.env.SHADOWFAX_BASE_URL || fallback).replace(/\/+$/, "")
}

function apiToken() {
  return text(process.env.SHADOWFAX_API_TOKEN || process.env.SHADOWFAX_TOKEN || process.env.SHADOWFAX_API_KEY)
}

function configuredSupplyChain(): SupplyChain | null {
  const raw = text(process.env.SHADOWFAX_SUPPLY_CHAIN).toLowerCase()
  if (raw === "surface") return "surface"
  if (raw === "regular") return "regular"
  return null
}

function errorText(value: unknown): string {
  if (value == null) return ""
  if (typeof value === "string") return value
  if (Array.isArray(value)) return value.map(errorText).filter(Boolean).join("; ")
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key}: ${errorText(item)}`)
      .join("; ")
  }
  return String(value)
}

function addressLine(address: ShipmentAddress) {
  return [address.address, address.address2].filter(Boolean).join(", ") || "Address"
}

function tierFor(service: string, chain: SupplyChain): string {
  const surface = chain === "surface"
  switch (service) {
    case "seller_pickup":
      return surface ? "Surface_Mkt" : "Marketplace"
    case "seller_delivery":
      return surface ? "Surface_RTS" : "RTS"
    case "customer_delivery":
    case "customer_pickup":
      return surface ? "Surface" : "Regular"
    default:
      return ""
  }
}

function parseSupplyChain(value: unknown): SupplyChain | null {
  const raw = text(value).toLowerCase()
  if (raw === "surface" || raw === "regular") return raw
  return null
}

/** Forward booking weights are grams. Reverse booking still uses kilograms. */
function grams(kg: number) {
  return Math.max(1, Math.round(kg * 1000))
}

function volumetricKg(pkg: { length: number; breadth: number; height: number }) {
  return (pkg.length * pkg.breadth * pkg.height) / 5000
}

export class ShadowfaxProvider implements EasyShipProvider {
  readonly name = "shadowfax" as const
  readonly displayName = "Shadowfax"

  private headers() {
    const token = apiToken()
    if (!token) {
      throw new Error("Shadowfax is not configured. Set SHADOWFAX_API_TOKEN from Shadowfax 360.")
    }
    const prefix = process.env.SHADOWFAX_AUTH_PREFIX ?? "Token"
    return {
      authorization: prefix ? `${prefix} ${token}` : token,
      "content-type": "application/json",
      accept: "application/json",
    }
  }

  private async call(label: string, path: string, init: RequestInit = {}) {
    return requestJson(`Shadowfax ${label}`, `${baseUrl()}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init.headers || {}) },
    })
  }

  private async servicesAt(service: string, pincode: string) {
    const query = new URLSearchParams({ service, pincodes: pincode })
    const json = await this.call("serviceability", `/v1/clients/serviceability/?${query}`)
    const rows: any[] = Array.isArray(json) ? json : Array.isArray(json?.results) ? json.results : Array.isArray(json?.data) ? json.data : []
    const row = rows.find((item) => pin(item?.code) === pin(pincode))
    return Array.isArray(row?.services) ? row.services.map((item: unknown) => String(item).toLowerCase()) : []
  }

  private async chainFailures(chain: SupplyChain, reverse: boolean, origin: string, destination: string) {
    const checks = reverse
      ? [
          { service: "customer_pickup", pincode: origin },
          { service: "seller_delivery", pincode: destination },
        ]
      : [
          { service: "seller_pickup", pincode: origin },
          { service: "seller_delivery", pincode: origin },
          { service: "customer_delivery", pincode: destination },
        ]
    const results = await Promise.all(
      checks.map(async (check) => {
        const services = await this.servicesAt(check.service, check.pincode)
        return { ...check, ok: services.includes(tierFor(check.service, chain).toLowerCase()) }
      })
    )
    return results.filter((result) => !result.ok)
  }

  private async serviceableChains(reverse: boolean, origin: string, destination: string) {
    const forced = configuredSupplyChain()
    const candidates: SupplyChain[] = forced ? [forced] : ["regular", "surface"]
    const checked = await Promise.all(
      candidates.map(async (chain) => ({ chain, failed: await this.chainFailures(chain, reverse, origin, destination) }))
    )
    const available = checked.filter((item) => item.failed.length === 0).map((item) => item.chain)
    if (available.length) return available
    const detail = checked
      .map((item) => `${item.chain}: ${item.failed.map((check) => `${check.service} ${check.pincode}`).join(", ")}`)
      .join("; ")
    const error = new Error(`Shadowfax is not serviceable (${detail})`) as Error & { code?: string }
    error.code = "PINCODE_NOT_SERVICEABLE"
    throw error
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    this.headers()
    const reverse = input.is_return === true
    const origin = pin(input.pickup_postcode)
    const destination = pin(input.delivery_postcode)
    if (!/^[1-9]\d{5}$/.test(origin) || !/^[1-9]\d{5}$/.test(destination)) {
      throw new Error("Shadowfax requires valid six-digit pickup and delivery pincodes")
    }

    const chains = await this.serviceableChains(reverse, origin, destination)
    const actual = positive(input.weight, 0.5)
    const volumetric = (positive(input.length, 10) * positive(input.breadth, 10) * positive(input.height, 10)) / 5000
    const weight = Math.round(Math.max(actual, volumetric) * 1000) / 1000
    const service = reverse ? "reverse" : "forward"
    const json = await this.call("rate calculator", "/v1/clients/rate_calculator/", {
      method: "POST",
      body: JSON.stringify({
        origin_pincode: Number(origin),
        destination_pincode: Number(destination),
        weight,
        service,
      }),
    })

    const freight = money(json?.shipping_rate)
    const gst = money(json?.gst)
    if (String(json?.message || "").toLowerCase() !== "success" || freight == null) {
      throw new Error(`Shadowfax rate unavailable: ${text(json?.message, "no rate for this pincode pair")}`)
    }
    const total = Math.round((freight + (gst || 0)) * 100) / 100
    const couriers: EasyShipCourier[] = chains.map((chain) =>
      courierBase({
        courier_id: stableProviderCourierId("shadowfax", `${service}:${chain}`),
        courier_name: reverse
          ? chain === "surface"
            ? "Shadowfax Surface Reverse"
            : "Shadowfax Reverse"
          : chain === "surface"
            ? "Shadowfax Surface"
            : "Shadowfax Regular",
        rate: total,
        freight_charge: freight,
        gst_amount: gst,
        charge_weight: weight,
        cod: !reverse && input.cod === true,
        is_surface: chain === "surface",
        courier_service: chain,
        courier_carrier: "shadowfax",
      })
    )
    return { couriers, rawAvailableCount: couriers.length, raw: json }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    return { pickup_location: address.pickup_location, pin_code: address.pin_code }
  }

  private parseCreated(json: any, fallbackId: string, label: string): EasyShipCreateResult {
    const awb = text(json?.data?.awb_number || json?.awb_number)
    const message = text(json?.message)
    if (/^failure$/i.test(message)) {
      const duplicateAwb = text(json?.AWB)
      const errors = errorText(json?.errors)
      if (duplicateAwb && /duplicate|already|exist/i.test(errors)) {
        return {
          order_id: text(json?.COID, fallbackId),
          shipment_id: duplicateAwb,
          awb: duplicateAwb,
          tracking_url: this.trackingUrlForAwb(duplicateAwb),
          raw: json,
        }
      }
      throw new Error(`Shadowfax ${label} failed: ${errors || "request rejected"}`)
    }
    if (!awb) {
      throw new Error(`Shadowfax ${label} did not return an AWB: ${errorText(json?.errors) || message || "unknown response"}`)
    }
    return {
      order_id: text(json?.data?.client_order_id || json?.data?.id, fallbackId),
      shipment_id: json?.data?.id ?? awb,
      awb,
      tracking_url: this.trackingUrlForAwb(awb),
      raw: json,
    }
  }

  private bookingChain(payload: Record<string, unknown>): SupplyChain {
    return parseSupplyChain(payload.courier_service) || configuredSupplyChain() || "regular"
  }

  async createForwardShipment(payload: Record<string, unknown>) {
    const { origin, destination } = forwardAddresses(payload)
    const pkg = packageOf(payload)
    const items = itemsOf(payload)
    const value = Math.max(1, orderValue(payload))
    const cod = isCodPayment(payload)
    const chain = this.bookingChain(payload)
    const orderId = text(payload.order_id, `OWEG-${Date.now()}`).slice(0, 200)
    const seller = {
      name: origin.name.slice(0, 100),
      contact: phone10(origin.phone),
      address_line_1: addressLine(origin),
      city: origin.city,
      state: origin.state,
      pincode: Number(origin.pincode),
    }
    const gstin = text(payload.gstin || (payload.pickup_address as any)?.gstin || process.env.SHADOWFAX_SELLER_GSTIN)
    const json = await this.call("forward order", "/v3/clients/orders/", {
      method: "POST",
      body: JSON.stringify({
        order_details: {
          client_order_id: orderId,
          product_value: value,
          payment_mode: cod ? "cod" : "prepaid",
          cod_amount: cod ? value : 0,
          actual_weight: grams(pkg.weight),
          volumetric_weight: grams(volumetricKg(pkg)),
          order_service: chain === "surface" ? "Surface" : "Regular",
          ...(gstin ? { gstin_number: gstin } : {}),
        },
        customer_details: {
          name: destination.name.slice(0, 100),
          contact: phone10(destination.phone),
          address_line_1: destination.address || "Address",
          address_line_2: destination.address2 || undefined,
          city: destination.city,
          state: destination.state,
          pincode: Number(destination.pincode),
        },
        pickup_details: { pickup_type: "seller", ...seller },
        return_details: { return_type: "seller", ...seller },
        product_details: (items.length ? items : [{ name: "Products", sku: "SKU", quantity: 1, price: value }]).map((item) => ({
          sku_name: item.name,
          sku_id: item.sku,
          price: item.price,
          quantity: item.quantity,
          category: text(process.env.SHADOWFAX_CATEGORY, "Others"),
          invoice_no: orderId,
        })),
      }),
    })
    return this.parseCreated(json, orderId, "forward order")
  }

  async createReversePickup(payload: Record<string, unknown>) {
    const { customer, vendor } = reverseAddresses(payload)
    const pkg = packageOf(payload)
    const items = itemsOf(payload)
    const value = Math.max(1, orderValue(payload))
    const chain = this.bookingChain(payload)
    const orderId = text(payload.order_id, `OWEG-RET-${Date.now()}`).slice(0, 200)
    const reason = text(payload.reason, "Customer return")
    const json = await this.call("reverse pickup", "/v1/clients/pickup/orders/", {
      method: "POST",
      body: JSON.stringify({
        customer_details: {
          name: customer.name.slice(0, 100),
          contact: phone10(customer.phone),
          address: addressLine(customer),
          city: customer.city,
          state: customer.state,
          pincode: Number(customer.pincode),
        },
        return_details: {
          return_type: "seller",
          name: vendor.name.slice(0, 100),
          contact: phone10(vendor.phone),
          address: addressLine(vendor),
          city: vendor.city,
          state: vendor.state,
          pincode: Number(vendor.pincode),
          email: vendor.email || undefined,
        },
        order_details: {
          client_order_id: orderId,
          price: value,
          total_amount: value,
          actual_weight: pkg.weight,
          volumetric_weight: Math.round(((pkg.length * pkg.breadth * pkg.height) / 5000) * 1000) / 1000,
          pickup_type: chain === "surface" ? "surface" : "regular",
        },
        sku_details: (items.length ? items : [{ name: "Return Item", sku: "SKU", quantity: 1, price: value }]).flatMap((item) =>
          Array.from({ length: item.quantity }, () => ({
            sku_name: item.name,
            client_sku_id: item.sku,
            price: item.price,
            return_reason: reason,
            category: text(process.env.SHADOWFAX_CATEGORY, "Others"),
          }))
        ),
      }),
    })
    return this.parseCreated(json, orderId, "reverse pickup")
  }

  async assignAwb() {
    return { awb: null, raw: { skipped: true, reason: "Shadowfax assigns the AWB when the order is created" } }
  }

  private trackingResult(awb: string, current: string, events: Array<{ status?: unknown; activity?: unknown; location?: unknown; date?: unknown }>, raw: unknown) {
    return {
      current_status: current,
      status: current,
      tracking_data: {
        courier_name: "Shadowfax",
        shipment_track: [{ awb_code: awb, current_status: current, courier_name: "Shadowfax" }],
        shipment_track_activities: events.map((event) => ({
          status: event.status,
          activity: event.activity,
          location: event.location,
          date: event.date,
        })),
      },
      raw,
    }
  }

  async trackByAwb(awb: string) {
    const id = encodeURIComponent(awb)
    let forwardError = ""
    try {
      const json = await this.call("tracking", `/v4/clients/orders/${id}/track/`)
      if (json?.order_details || Array.isArray(json?.tracking_details)) {
        const details = json.order_details || {}
        const events: any[] = Array.isArray(json.tracking_details) ? json.tracking_details : []
        return this.trackingResult(
          awb,
          text(details.status_display || details.status, "unknown"),
          events.map((event) => ({
            status: event.status || event.status_id,
            activity: event.remarks || event.status,
            location: event.location,
            date: event.created,
          })),
          json
        )
      }
      forwardError = text(json?.message, "forward tracking unavailable")
    } catch (error: any) {
      forwardError = text(error?.message, "forward tracking unavailable")
    }

    try {
      const json = await this.call("reverse tracking", `/v4/clients/requests/${id}`)
      if (json?.status || json?.client_request_id || json?.request_type === "pickup") {
        const events: any[] = Array.isArray(json.pickup_request_state_histories) ? json.pickup_request_state_histories : []
        return this.trackingResult(
          awb,
          text(json.status, "unknown"),
          events.map((event) => ({
            status: event.state,
            activity: event.comment || event.state,
            location: event.current_location,
            date: event.created_at,
          })),
          json
        )
      }
      throw new Error(text(json?.responseMsg || json?.message, "reverse tracking unavailable"))
    } catch (error: any) {
      throw new Error(`Shadowfax tracking failed for ${awb}: ${forwardError}; ${text(error?.message)}`)
    }
  }

  async cancelOrders(ids: string[]) {
    const results: any[] = []
    for (const id of ids.map((value) => text(value)).filter(Boolean)) {
      let forwardMessage = ""
      try {
        const json = await this.call("cancel", "/v3/clients/orders/cancel/", {
          method: "POST",
          body: JSON.stringify({ request_id: id, cancel_remarks: "Cancelled by admin" }),
        })
        const code = Number(json?.responseCode)
        const message = text(json?.responseMsg || json?.message)
        if ((!Number.isFinite(code) || code === 200 || code === 0) && !/fail|invalid|cannot|not found/i.test(message)) {
          results.push(json)
          continue
        }
        if (/already cancel/i.test(message)) {
          results.push(json)
          continue
        }
        forwardMessage = message || "forward cancellation rejected"
      } catch (error: any) {
        forwardMessage = text(error?.message, "forward cancellation rejected")
        if (/already cancel/i.test(forwardMessage)) {
          results.push({ request_id: id, message: forwardMessage })
          continue
        }
      }

      const json = await this.call("reverse cancel", "/v2/clients/requests/mark_cancel", {
        method: "POST",
        body: JSON.stringify({ request_id: id, cancel_remarks: "Cancelled by admin" }),
      })
      const code = Number(json?.responseCode)
      const message = text(json?.responseMsg || json?.message)
      if (Number.isFinite(code) && code !== 200 && code !== 0 && !/already cancel/i.test(message)) {
        throw new Error(`Shadowfax cancel failed for ${id}: ${forwardMessage}; ${message}`)
      }
      if (/fail|invalid|cannot|not found/i.test(message) && !/already cancel/i.test(message)) {
        throw new Error(`Shadowfax cancel failed for ${id}: ${forwardMessage}; ${message}`)
      }
      results.push(json)
    }
    return { cancelled: ids, raw: results }
  }

  trackingUrlForAwb(awb: string) {
    return `https://shadowfax.in/track-order/${encodeURIComponent(awb)}`
  }
}
