import { createHash } from "crypto"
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

/**
 * Xpressbees shipping platform custom API (https://shipment.xpressbees.com).
 * Official reference: https://documenter.getpostman.com/view/15188467/2s9YyzcxWT
 * Weights sent to Xpressbees are in grams. Warehouse names are limited to 20 characters.
 */

const DEFAULT_BASE = "https://shipment.xpressbees.com/api"
const STAGING_BASE = "https://shipment-staging.xpressbees.com/api"

type TokenCache = { token: string; expiresAt: number; key: string }
let tokenCache: TokenCache | null = null
let loginInFlight: { key: string; promise: Promise<string> } | null = null

type Warehouse = {
  name: string
  pincode: string
  address: string
  phone: string
  active: boolean
}

function baseUrl() {
  const configured = text(process.env.XPRESSBEES_BASE_URL)
  if (configured) return configured.replace(/\/+$/, "")
  return /^(test|sandbox|staging|dummy)$/i.test(text(process.env.XPRESSBEES_MODE)) ? STAGING_BASE : DEFAULT_BASE
}

function credentials() {
  return {
    email: text(process.env.XPRESSBEES_EMAIL),
    password: text(process.env.XPRESSBEES_PASSWORD),
    token: text(process.env.XPRESSBEES_API_TOKEN),
  }
}

function messageOf(json: any, fallback: string) {
  const value = json?.message ?? json?.error ?? json?.errors
  if (Array.isArray(value)) return value.map((item) => String(item)).join("; ").trim() || fallback
  if (value && typeof value === "object") {
    return Object.values(value).flat().map((item) => String(item)).join("; ").trim() || fallback
  }
  return text(String(value ?? "").replace(/\s*\n\s*/g, "; "), fallback).replace(/;\s*$/, "")
}

function failed(json: any) {
  return json?.status === false || json?.status === 0 || json?.status === "false"
}

function grams(kg: number) {
  return Math.max(1, Math.round(kg * 1000))
}

/** Xpressbees rejects decimal package sides; round up so the parcel still fits. */
function cm(value: number) {
  return Math.max(1, Math.ceil(value))
}

function shortReference(prefix: string, value: string) {
  const clean = value.replace(/[^a-zA-Z0-9_-]/g, "")
  if (clean.length + prefix.length <= 20 && clean) return `${prefix}${clean}`
  const digest = createHash("sha256").update(value || `${Date.now()}`).digest("hex").slice(0, 20 - prefix.length)
  return `${prefix}${digest}`
}

function warehouseName(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, 20).trim()
}

function normalize(value: unknown) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
}

function jwtExpiry(token: string) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"))
    const exp = Number(payload?.exp)
    if (Number.isFinite(exp) && exp > 0) return exp * 1000
  } catch {
    // Opaque token: use a short cache lifetime.
  }
  return Date.now() + 10 * 60 * 1000
}

function warehouseMap(): Record<string, string> {
  const raw = text(process.env.XPRESSBEES_WAREHOUSE_MAP)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object")
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, text(value)]))
  } catch {
    throw new Error('XPRESSBEES_WAREHOUSE_MAP must be a JSON object such as {"v-vendor-abc123":"Warehouse 1"}')
  }
}

function rowsOf(json: any): any[] {
  const candidates = [json?.data?.records, json?.data?.data, json?.data, json?.records, json]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate
  }
  return []
}

function extractWarehouses(json: any): Warehouse[] {
  return rowsOf(json)
    .map((row) => ({
      name: text(row?.name || row?.warehouse_name),
      pincode: pin(row?.zip || row?.pincode || row?.pin_code),
      address: text(row?.address_1 || row?.address),
      phone: phone10(row?.phone),
      active: !(row?.status === 0 || row?.status === "0" || row?.status === false || /^inactive$/i.test(String(row?.status || ""))),
    }))
    .filter((row) => row.name)
}

function isReverseService(row: any) {
  return /reverse/i.test(String(row?.name || "")) || String(row?.reverse_pickup ?? "") === "1"
}

/** Chargeable grams: higher of actual weight and volumetric weight (L×B×H/5000). */
export function xpressbeesChargeableGrams(input: {
  weightKg: number
  length: number
  breadth: number
  height: number
}) {
  const volumetricKg = (input.length * input.breadth * input.height) / 5000
  return Math.max(1, Math.ceil(Math.max(input.weightKg, volumetricKg) * 1000))
}

function slabGrams(row: any) {
  const min = Number(row?.min_weight)
  if (Number.isFinite(min) && min > 0) return min
  const billed = Number(row?.chargeable_weight)
  if (Number.isFinite(billed) && billed > 0) return billed
  const named = String(row?.name || row?.courier_name || "").match(/(\d+(?:\.\d+)?)\s*k\.?\s*g/i)
  if (named) {
    const kg = Number(named[1])
    if (Number.isFinite(kg) && kg > 0) return Math.round(kg * 1000)
  }
  return null
}

/**
 * Xpressbees serviceability returns every account weight slab.
 * Keep the slabs that can carry this parcel, up to the smallest slab that covers it.
 */
export function suitableXpressbeesRows(rows: any[], chargeableGrams: number) {
  const slabs = rows.map(slabGrams).filter((value): value is number => value != null)
  if (!slabs.length) return rows
  const covering = slabs.filter((slab) => slab + 0.001 >= chargeableGrams)
  const ceiling = covering.length ? Math.min(...covering) : Math.max(...slabs)
  return rows.filter((row) => {
    const slab = slabGrams(row)
    return slab == null || slab <= ceiling + 0.001
  })
}

export function resetXpressbeesTokenCache() {
  tokenCache = null
  loginInFlight = null
}

export class XpressbeesProvider implements EasyShipProvider {
  readonly name = "xpressbees" as const
  readonly displayName = "Xpressbees"

  private assertConfigured() {
    const { email, password, token } = credentials()
    if (!token && (!email || !password)) {
      throw new Error(
        "Xpressbees is not configured. Set XPRESSBEES_EMAIL and XPRESSBEES_PASSWORD for the shipment.xpressbees.com account."
      )
    }
  }

  private async token(force = false): Promise<string> {
    this.assertConfigured()
    const { email, password, token: fixed } = credentials()
    if (fixed) return fixed
    const key = `${baseUrl()}|${email}`
    if (!force && tokenCache && tokenCache.key === key && tokenCache.expiresAt > Date.now() + 30_000) {
      return tokenCache.token
    }
    if (!force && loginInFlight?.key === key) return loginInFlight.promise

    const promise = (async () => {
      const json = await requestJson("Xpressbees login", `${baseUrl()}/users/login`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ email, password }),
      }, 40000)
      const token = typeof json?.data === "string" ? json.data : text(json?.data?.token || json?.token)
      if (failed(json) || !token) {
        throw new Error(`Xpressbees login failed: ${messageOf(json, "no token returned")}`)
      }
      tokenCache = { token, expiresAt: jwtExpiry(token), key }
      return token
    })()
    loginInFlight = { key, promise }
    try {
      return await promise
    } finally {
      if (loginInFlight?.promise === promise) loginInFlight = null
    }
  }

  private async call(label: string, path: string, init: RequestInit = {}, retry = true): Promise<any> {
    const token = await this.token()
    let json: any
    try {
      json = await requestJson(`Xpressbees ${label}`, `${baseUrl()}${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${token}`,
          ...(init.headers || {}),
        },
      })
    } catch (error: any) {
      if (retry && !credentials().token && /HTTP 401|token/i.test(String(error?.message || ""))) {
        await this.token(true)
        return this.call(label, path, init, false)
      }
      throw error
    }
    if (failed(json)) {
      const message = messageOf(json, "request rejected")
      if (retry && !credentials().token && /token|unauthori[sz]ed|unauthenticated/i.test(message)) {
        await this.token(true)
        return this.call(label, path, init, false)
      }
      const error = new Error(`Xpressbees ${label} failed: ${message}`) as Error & { code?: string }
      if (/not serviceable|unserviceable|not available|no record/i.test(message)) error.code = "PINCODE_NOT_SERVICEABLE"
      throw error
    }
    return json
  }

  private async rates(input: {
    origin: string
    destination: string
    paymentType: "cod" | "prepaid" | "reverse"
    orderAmount: number
    weightKg: number
    length: number
    breadth: number
    height: number
  }) {
    const reverse = input.paymentType === "reverse"
    return this.call("serviceability", "/courier/serviceability", {
      method: "POST",
      body: JSON.stringify({
        origin: input.origin,
        destination: input.destination,
        payment_type: input.paymentType,
        order_amount: String(input.orderAmount),
        weight: String(grams(input.weightKg)),
        length: String(cm(input.length)),
        breadth: String(cm(input.breadth)),
        height: String(cm(input.height)),
        ...(reverse ? { is_reverse: 1, is_qc: 0, qc_check: 0 } : {}),
      }),
    })
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    this.assertConfigured()
    const reverse = input.is_return === true
    const origin = pin(input.pickup_postcode)
    const destination = pin(input.delivery_postcode)
    if (!/^[1-9]\d{5}$/.test(origin) || !/^[1-9]\d{5}$/.test(destination)) {
      throw new Error("Xpressbees requires valid six-digit pickup and delivery pincodes")
    }
    const weightKg = positive(input.weight, 0.5)
    const length = cm(positive(input.length, 10))
    const breadth = cm(positive(input.breadth, 10))
    const height = cm(positive(input.height, 10))
    const json = await this.rates({
      origin,
      destination,
      paymentType: reverse ? "reverse" : input.cod ? "cod" : "prepaid",
      orderAmount: positive(input.declared_value, 100),
      weightKg,
      length,
      breadth,
      height,
    })

    const rows: any[] = rowsOf(json)
    const reverseRows = rows.filter(isReverseService)
    const routed = reverse
      ? reverseRows.length ? reverseRows : rows
      : rows.filter((row) => !isReverseService(row))
    const selected = suitableXpressbeesRows(
      routed,
      xpressbeesChargeableGrams({ weightKg, length, breadth, height })
    )

    const couriers: EasyShipCourier[] = selected.flatMap((row) => {
      const id = text(row?.id || row?.courier_id)
      const name = text(row?.name || row?.courier_name)
      if (!id || !name) return []
      const total = money(row?.total_charges)
      const freight = money(row?.freight_charges)
      const chargeable = Number(row?.chargeable_weight)
      return [
        courierBase({
          courier_id: stableProviderCourierId("xpressbees", `${reverse ? "reverse" : "forward"}:${id}`),
          courier_name: name,
          rate: total ?? freight,
          freight_charge: freight,
          cod_charges: money(row?.cod_charges),
          charge_weight: Number.isFinite(chargeable) && chargeable > 0 ? chargeable / 1000 : null,
          cod: !reverse && input.cod === true,
          is_surface: !/air|express|same day|next day/i.test(name),
          etd: row?.expected_delivery ? String(row.expected_delivery) : null,
          courier_service: id,
          courier_carrier: "xpressbees",
        }),
      ]
    })

    if (!couriers.length) {
      const error = new Error(
        `Xpressbees is not serviceable between ${origin} and ${destination}${reverse ? " for reverse pickup" : ""}`
      ) as Error & { code?: string }
      error.code = "PINCODE_NOT_SERVICEABLE"
      throw error
    }
    couriers.sort((a, b) => (a.rate ?? Number.POSITIVE_INFINITY) - (b.rate ?? Number.POSITIVE_INFINITY))
    return { couriers, rawAvailableCount: couriers.length, raw: json }
  }

  private async listWarehouses(): Promise<Warehouse[] | null> {
    for (const path of ["/warehouse/list?limit=500&page=1", "/warehouse"]) {
      try {
        const json = await this.call("warehouse list", path)
        return extractWarehouses(json)
      } catch {
        // Try the next listing route; booking still sends the full pickup address.
      }
    }
    return null
  }

  private matchWarehouse(warehouses: Warehouse[], wanted: string, address: { pincode: string; address: string; phone: string }) {
    const active = warehouses.filter((row) => row.active)
    const byName = active.find((row) => normalize(row.name) === normalize(wanted))
    if (byName && (!byName.pincode || byName.pincode === address.pincode)) return byName.name
    const byAddress = active.find(
      (row) =>
        row.pincode === address.pincode &&
        normalize(row.address) &&
        (normalize(row.address) === normalize(address.address) ||
          normalize(address.address).includes(normalize(row.address)) ||
          normalize(row.address).includes(normalize(address.address)))
    )
    if (byAddress) return byAddress.name
    const byPhone = active.filter((row) => row.pincode === address.pincode && address.phone && row.phone === address.phone)
    if (byPhone.length === 1) return byPhone[0].name
    return byName?.name || ""
  }

  private async registerWarehouse(name: string, address: EasyShipPickupAddress) {
    const json = await this.call("warehouse creation", "/warehouse/create", {
      method: "POST",
      body: JSON.stringify({
        name,
        contact_name: address.name || name,
        email: address.email || undefined,
        phone: phone10(address.phone),
        address_1: address.address,
        address_2: address.address_2 || "",
        city: address.city,
        state: address.state,
        zip: pin(address.pin_code),
        ...(address.gstin ? { gst_number: address.gstin } : {}),
      }),
    })
    return !failed(json)
  }

  /**
   * Xpressbees books against a warehouse name registered in the Xpressbees panel.
   * Reuse a registered warehouse for the vendor address, otherwise register it.
   */
  private async resolveWarehouse(
    wantedName: string,
    address: { name: string; email: string; phone: string; address: string; address_2: string; city: string; state: string; pincode: string; gstin?: string },
    create: boolean
  ) {
    const map = warehouseMap()
    const mapped = text(map[wantedName])
    if (mapped) return warehouseName(mapped)
    const fixed = text(process.env.XPRESSBEES_WAREHOUSE_NAME)
    if (fixed && Object.keys(map).length === 0) return warehouseName(fixed)

    const wanted = warehouseName(wantedName || address.name || "OWEG")
    const warehouses = await this.listWarehouses()
    if (warehouses) {
      const match = this.matchWarehouse(warehouses, wanted, {
        pincode: pin(address.pincode),
        address: address.address,
        phone: phone10(address.phone),
      })
      if (match) return match
    } else if (!create) {
      return wanted
    }

    if (!create) return wanted
    try {
      await this.registerWarehouse(wanted, {
        pickup_location: wanted,
        name: address.name,
        email: address.email,
        phone: address.phone,
        address: address.address,
        address_2: address.address_2,
        city: address.city,
        state: address.state,
        country: "India",
        pin_code: address.pincode,
        gstin: address.gstin,
      })
    } catch (error: any) {
      const message = text(error?.message)
      if (!/already|exist|duplicate|taken/i.test(message)) {
        // Booking still sends the full pickup address under this warehouse name;
        // Xpressbees reports it if the warehouse name is not accepted.
        console.warn(
          `[Xpressbees] Warehouse "${wanted}" could not be registered: ${message}. ` +
            "If booking is refused, add the pickup address in the Xpressbees panel or map it with XPRESSBEES_WAREHOUSE_MAP."
        )
        return wanted
      }
    }
    const after = await this.listWarehouses()
    if (after) {
      const match = this.matchWarehouse(after, wanted, {
        pincode: pin(address.pincode),
        address: address.address,
        phone: phone10(address.phone),
      })
      if (match) return match
    }
    return wanted
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    const name = await this.resolveWarehouse(
      address.pickup_location,
      {
        name: address.name || address.vendor_name || address.pickup_location,
        email: address.email,
        phone: address.phone,
        address: address.address,
        address_2: address.address_2 || "",
        city: address.city,
        state: address.state,
        pincode: address.pin_code,
        gstin: address.gstin,
      },
      true
    )
    return { pickup_location: name, pin_code: address.pin_code }
  }

  private async selectedCourierId(
    payload: Record<string, unknown>,
    route: { origin: string; destination: string; reverse: boolean; cod: boolean; amount: number; weight: number; length: number; breadth: number; height: number }
  ) {
    const service = text(payload.courier_service)
    if (/^\d+$/.test(service)) return service

    const wantedName = text(payload.courier_name || payload.logistics)
    const json = await this.rates({
      origin: route.origin,
      destination: route.destination,
      paymentType: route.reverse ? "reverse" : route.cod ? "cod" : "prepaid",
      orderAmount: route.amount,
      weightKg: route.weight,
      length: route.length,
      breadth: route.breadth,
      height: route.height,
    })
    const rows = rowsOf(json)
    const match = wantedName ? rows.find((row) => normalize(row?.name || row?.courier_name) === normalize(wantedName)) : undefined
    const id = text(match?.id || match?.courier_id)
    if (!id) {
      throw new Error(
        `Select an Xpressbees courier from the current Xpressbees quote${wantedName ? `; "${wantedName}" is not available for this route` : ""}`
      )
    }
    return id
  }

  private parseCreated(json: any, fallbackId: string, label: string): EasyShipCreateResult {
    const data = json?.data && typeof json.data === "object" ? json.data : json
    const awb = text(data?.awb_number || data?.awb)
    if (!awb) {
      throw new Error(`Xpressbees ${label} did not return an AWB: ${messageOf(json, "check the Xpressbees panel before booking again")}`)
    }
    return {
      order_id: data?.order_id ?? fallbackId,
      shipment_id: data?.shipment_id ?? awb,
      awb,
      label_url: text(data?.label) || null,
      tracking_url: this.trackingUrlForAwb(awb),
      raw: {
        ...json,
        courier_id: data?.courier_id,
        courier_name: data?.courier_name,
        manifest: data?.manifest,
      },
    }
  }

  private party(address: ShipmentAddress) {
    return {
      name: address.name.slice(0, 200),
      address: (address.address || "Address").slice(0, 200),
      address_2: address.address2.slice(0, 200),
      city: address.city.slice(0, 40),
      state: address.state.slice(0, 40),
      pincode: address.pincode,
      phone: phone10(address.phone),
    }
  }

  async createForwardShipment(payload: Record<string, unknown>) {
    const { origin, destination } = forwardAddresses(payload)
    const pkg = packageOf(payload)
    const length = cm(pkg.length)
    const breadth = cm(pkg.breadth)
    const height = cm(pkg.height)
    const items = itemsOf(payload)
    const value = Math.max(1, Math.round(orderValue(payload) * 100) / 100)
    const cod = isCodPayment(payload)
    const reference = shortReference("", text(payload.order_id, `OWEG${Date.now()}`))
    const pickupName = text(payload.pickup_location, origin.name)
    const warehouse = warehouseName(pickupName)
    const courierId = await this.selectedCourierId(payload, {
      origin: origin.pincode,
      destination: destination.pincode,
      reverse: false,
      cod,
      amount: value,
      weight: pkg.weight,
      length,
      breadth,
      height,
    })
    const gstin = text(payload.gstin || (payload.pickup_address as any)?.gstin)

    const json = await this.call("forward booking", "/shipments2", {
      method: "POST",
      body: JSON.stringify({
        order_number: reference,
        shipping_charges: 0,
        discount: 0,
        cod_charges: 0,
        payment_type: cod ? "cod" : "prepaid",
        order_amount: value,
        package_weight: grams(pkg.weight),
        package_length: length,
        package_breadth: breadth,
        package_height: height,
        request_auto_pickup: /^no$/i.test(text(process.env.XPRESSBEES_AUTO_PICKUP)) ? "no" : "yes",
        consignee: this.party(destination),
        pickup: {
          warehouse_name: warehouse,
          ...this.party(origin),
          ...(gstin ? { gst_number: gstin } : {}),
        },
        is_rto_different: "no",
        order_items: (items.length ? items : [{ name: "Products", sku: "SKU", quantity: 1, price: value }]).map((item) => ({
          name: item.name.slice(0, 200),
          qty: String(item.quantity),
          price: item.price.toFixed(2),
          sku: item.sku,
        })),
        courier_id: courierId,
        collectable_amount: cod ? value.toFixed(2) : "0",
      }),
    })
    return this.parseCreated(json, reference, "forward booking")
  }

  async createReversePickup(payload: Record<string, unknown>) {
    const { customer, vendor } = reverseAddresses(payload)
    const pkg = packageOf(payload)
    const length = cm(pkg.length)
    const breadth = cm(pkg.breadth)
    const height = cm(pkg.height)
    const items = itemsOf(payload)
    const value = Math.max(1, Math.round(orderValue(payload) * 100) / 100)
    const reference = shortReference("R", text(payload.order_id, `RET${Date.now()}`))
    const wanted = text(payload.pickup_location || payload.vendor_pickup_alias, vendor.name)
    const warehouse = await this.resolveWarehouse(
      wanted,
      {
        name: vendor.name,
        email: vendor.email,
        phone: vendor.phone,
        address: vendor.address,
        address_2: vendor.address2,
        city: vendor.city,
        state: vendor.state,
        pincode: vendor.pincode,
        gstin: text(payload.gstin) || undefined,
      },
      true
    )
    const courierId = await this.selectedCourierId(payload, {
      origin: customer.pincode,
      destination: vendor.pincode,
      reverse: true,
      cod: false,
      amount: value,
      weight: pkg.weight,
      length,
      breadth,
      height,
    })
    const productItems = items.length ? items : [{ name: "Return Item", sku: "SKU", quantity: 1, price: value }]
    const quantity = productItems.reduce((sum, item) => sum + item.quantity, 0)

    // Reverse booking: consignee is the customer the parcel is collected from,
    // pickup is the vendor warehouse that receives the return.
    const json = await this.call("reverse booking", "/reverseshipments", {
      method: "POST",
      body: JSON.stringify({
        order_id: reference,
        request_auto_pickup: /^no$/i.test(text(process.env.XPRESSBEES_AUTO_PICKUP)) ? "no" : "yes",
        consignee: this.party(customer),
        pickup: {
          warehouse_name: warehouse,
          ...this.party(vendor),
        },
        categories: text(process.env.XPRESSBEES_REVERSE_CATEGORY, "Others"),
        product_name: productItems.map((item) => item.name).join(", ").slice(0, 200),
        product_qty: String(quantity),
        product_amount: value.toFixed(2),
        package_weight: grams(pkg.weight),
        package_length: String(length),
        package_breadth: String(breadth),
        package_height: String(height),
        courier_id: courierId,
        qccheck: "0",
        uploadedimage: "",
        uploadedimage_2: "",
        uploadedimage_3: "",
        uploadedimage_4: "",
        product_usage: "0",
        product_damage: "0",
        brandname: "0",
        brandnametype: "",
        productsize: "0",
        productsizetype: "",
        productcolor: "0",
        productcolourtype: "",
      }),
    })
    return this.parseCreated(json, reference, "reverse booking")
  }

  async assignAwb() {
    return { awb: null, raw: { skipped: true, reason: "Xpressbees assigns the AWB when the shipment is booked" } }
  }

  async trackByAwb(awb: string) {
    const json = await this.call("tracking", `/shipments2/track/${encodeURIComponent(awb)}`)
    const data = json?.data || {}
    const current = text(data.status, "unknown")
    const history: any[] = Array.isArray(data.history) ? data.history : []
    return {
      current_status: current,
      status: current,
      tracking_data: {
        courier_name: "Xpressbees",
        shipment_track: [
          {
            awb_code: text(data.awb_number, awb),
            current_status: current,
            courier_name: "Xpressbees",
            ...(data.rto_awb ? { rto_awb: data.rto_awb } : {}),
          },
        ],
        shipment_track_activities: history.map((event) => ({
          status: event?.status_code,
          activity: event?.message,
          location: event?.location,
          date: event?.event_time,
        })),
      },
      raw: json,
    }
  }

  async cancelOrders(ids: string[]) {
    const results: any[] = []
    for (const awb of ids.map((value) => text(value)).filter(Boolean)) {
      try {
        const json = await this.call("cancellation", "/shipments2/cancel", {
          method: "POST",
          body: JSON.stringify({ awb }),
        })
        results.push({ awb, ...json })
      } catch (error: any) {
        const message = text(error?.message)
        if (/already cancel/i.test(message)) {
          results.push({ awb, message })
          continue
        }
        throw error
      }
    }
    return { cancelled: ids, raw: results }
  }

  trackingUrlForAwb(awb: string) {
    return `https://www.xpressbees.com/track?isawb=Yes&track=${encodeURIComponent(awb)}`
  }
}
