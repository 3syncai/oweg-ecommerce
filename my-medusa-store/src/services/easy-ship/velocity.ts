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

const DEFAULT_BASE = "https://shazam.velocity.in"
const warehouseCache = new Map<string, string>()

function baseUrl() {
  return String(process.env.VELOCITY_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "")
}

function apiToken() {
  return text(process.env.VELOCITY_API_TOKEN || process.env.VELOCITY_TOKEN || process.env.VELOCITY_API_KEY)
}

function grams(kg: number) {
  return Math.max(1, Math.round(kg * 1000))
}

function warehouseIdOf(value: unknown) {
  const id = text(value)
  return /^WH[A-Z0-9]+$/i.test(id) ? id : ""
}

function addressLine(address: ShipmentAddress) {
  return [address.address, address.address2].filter(Boolean).join(", ") || "Address"
}

function orderDate(value: unknown) {
  const raw = text(value)
  const date = raw ? new Date(raw) : new Date()
  if (Number.isNaN(date.getTime())) {
    return raw.slice(0, 16).replace("T", " ")
  }
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function paymentMethod(cod: boolean) {
  return cod ? "COD" : "PREPAID"
}

function itemRows(payload: Record<string, unknown>, fallbackName: string) {
  const items = itemsOf(payload)
  const value = Math.max(1, orderValue(payload))
  const rows = (items.length ? items : [{ name: fallbackName, sku: "SKU", quantity: 1, price: value }]).map((item) => ({
    name: item.name,
    sku: item.sku,
    units: item.quantity,
    quantity: item.quantity,
    selling_price: item.price,
    price: item.price,
  }))
  return rows
}

function warehouseEmail(address: { email?: string }) {
  return text(address.email || process.env.VELOCITY_WAREHOUSE_EMAIL || process.env.SMTP_FROM_EMAIL, "ops@oweg.in")
}

function warehouseKey(address: EasyShipPickupAddress | ShipmentAddress) {
  const pinCode = "pin_code" in address ? address.pin_code : address.pincode
  const phone = address.phone
  const line = "pin_code" in address ? address.address : address.address
  const city = address.city
  return [pin(pinCode), phone10(phone), text(line).toLowerCase(), text(city).toLowerCase()].join("|")
}

function failed(json: any) {
  const status = text(json?.status).toUpperCase()
  return json?.meta?.success === false || status === "ERROR" || json?.status === 0 || json?.status === false
}

function errorMessage(json: any, fallback: string) {
  return text(json?.meta?.details || json?.meta?.message || json?.message || json?.details, fallback)
}

function payloadOf(json: any) {
  if (json?.payload && typeof json.payload === "object") return json.payload
  if (json?.result && typeof json.result === "object" && !Array.isArray(json.result)) return json.result
  return json || {}
}

export class VelocityProvider implements EasyShipProvider {
  readonly name = "velocity" as const
  readonly displayName = "Velocity"

  private headers() {
    const token = apiToken()
    if (!token) {
      throw new Error("Velocity is not configured. Set VELOCITY_API_TOKEN from Velocity Shipping API keys.")
    }
    return {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
    }
  }

  private async call(label: string, path: string, init: RequestInit = {}) {
    const json = await requestJson(`Velocity ${label}`, `${baseUrl()}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init.headers || {}) },
    })
    if (failed(json)) {
      throw new Error(`Velocity ${label} failed: ${errorMessage(json, "request rejected")}`)
    }
    return json
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    this.headers()
    const reverse = input.is_return === true
    const origin = pin(input.pickup_postcode)
    const destination = pin(input.delivery_postcode)
    if (!/^[1-9]\d{5}$/.test(origin) || !/^[1-9]\d{5}$/.test(destination)) {
      throw new Error("Velocity requires valid six-digit pickup and delivery pincodes")
    }

    const weightKg = positive(input.weight, 0.5)
    const length = positive(input.length, 10)
    const breadth = positive(input.breadth, 10)
    const height = positive(input.height, 10)
    const cod = !reverse && input.cod === true
    const declared = Math.max(1, positive(input.declared_value, 100))

    const json = await this.call("rates", "/custom/api/v1/rates", {
      method: "POST",
      body: JSON.stringify({
        journey_type: reverse ? "return" : "forward",
        origin_pincode: origin,
        destination_pincode: destination,
        dead_weight: grams(weightKg),
        length,
        width: breadth,
        height,
        ...(reverse
          ? { qc_applicable: false }
          : {
              payment_method: cod ? "cod" : "prepaid",
              ...(cod ? { shipment_value: declared } : {}),
            }),
      }),
    })

    const rows: any[] = Array.isArray(json?.result?.serviceable_couriers)
      ? json.result.serviceable_couriers
      : Array.isArray(json?.serviceable_couriers)
        ? json.serviceable_couriers
        : []
    const chargeableGrams = Number(json?.result?.shipment_details?.applicable_weight)
    const chargeWeight = Number.isFinite(chargeableGrams) && chargeableGrams > 0 ? chargeableGrams / 1000 : weightKg

    const couriers: EasyShipCourier[] = rows.flatMap((row) => {
      const carrierId = text(row?.carrier_id)
      const name = text(row?.carrier_name)
      const status = row?.status
      if (!carrierId || !name) return []
      if (status === false || /inactive|disabled/i.test(String(status || ""))) return []
      const charges = row?.charges || {}
      const freight = money(reverse ? charges.return_freight_charges : charges.forward_freight_charges)
      const total =
        money(reverse ? charges.total_return_charges : charges.total_forward_charges) ??
        (freight != null ? Math.round((freight + (money(charges.cod_charges) || 0) + (money(row?.platform_fee) || 0)) * 100) / 100 : null)
      const rate = total ?? freight
      const etd =
        text(row?.expected_delivery?.delivery?.human_readable) ||
        text(row?.expected_delivery?.delivery) ||
        text(row?.expected_delivery_date) ||
        null
      return [
        courierBase({
          courier_id: stableProviderCourierId("velocity", `${reverse ? "return" : "forward"}:${carrierId}`),
          courier_name: name,
          rate,
          freight_charge: freight,
          rto_charges: money(charges.rto_charges),
          cod_charges: money(charges.cod_charges),
          charge_weight: chargeWeight,
          cod,
          is_surface: !/air|express|ndd|same day/i.test(`${name} ${row?.service_level || ""}`),
          etd,
          courier_service: carrierId,
          courier_carrier: text(row?.carrier_code, "velocity"),
        }),
      ]
    })

    if (!couriers.length) {
      throw new Error("Velocity has no serviceable courier for this pincode pair")
    }
    return { couriers, rawAvailableCount: couriers.length, raw: json }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    const existing = warehouseIdOf(address.pickup_location) || text(process.env.VELOCITY_WAREHOUSE_ID)
    if (existing) return { pickup_location: existing, pin_code: address.pin_code }
    const warehouseId = await this.createWarehouse({
      pickup_location: address.pickup_location,
      name: address.name || address.vendor_name || address.pickup_location,
      email: address.email,
      phone: address.phone,
      address: address.address,
      address_2: address.address_2,
      city: address.city,
      state: address.state,
      pin_code: address.pin_code,
      gstin: address.gstin,
      fingerprint: address.fingerprint,
    })
    return { pickup_location: warehouseId, pin_code: address.pin_code }
  }

  private async createWarehouse(address: {
    pickup_location?: string
    name: string
    email?: string
    phone: string
    address: string
    address_2?: string
    city: string
    state: string
    pin_code: string
    gstin?: string
    fingerprint?: string
  }) {
    const key = warehouseKey({
      pickup_location: address.pickup_location || address.name,
      name: address.name,
      email: address.email || "",
      phone: address.phone,
      address: address.address,
      address_2: address.address_2,
      city: address.city,
      state: address.state,
      country: "India",
      pin_code: address.pin_code,
    })
    const cached = warehouseCache.get(key)
    if (cached) return cached

    const suffix = text(address.fingerprint).replace(/[^a-z0-9]/gi, "").slice(0, 6)
    const name = `OWEG ${text(address.pickup_location || address.name, "Warehouse")}${suffix ? ` ${suffix}` : ""}`.slice(0, 50)
    const json = await this.call("warehouse", "/custom/api/v1/warehouse", {
      method: "POST",
      body: JSON.stringify({
        name: name.length >= 3 ? name : "OWEG Warehouse",
        phone_number: phone10(address.phone),
        email: warehouseEmail(address),
        contact_person: text(address.name, "OWEG").slice(0, 80),
        ...(address.gstin ? { gst_no: address.gstin } : {}),
        address_attributes: {
          street_address: [address.address, address.address_2].filter(Boolean).join(", ") || "Address",
          zip: pin(address.pin_code),
          city: address.city,
          state: address.state,
          country: "India",
        },
      }),
    })
    const warehouseId = warehouseIdOf(payloadOf(json).warehouse_id || json?.warehouse_id)
    if (!warehouseId) {
      throw new Error(`Velocity warehouse create did not return a warehouse_id: ${errorMessage(json, "unknown response")}`)
    }
    warehouseCache.set(key, warehouseId)
    return warehouseId
  }

  private async resolveWarehouseId(payload: Record<string, unknown>, origin: ShipmentAddress) {
    const existing =
      warehouseIdOf(payload.warehouse_id) ||
      warehouseIdOf(payload.pickup_location) ||
      text(process.env.VELOCITY_WAREHOUSE_ID)
    if (existing) return existing
    return this.createWarehouse({
      pickup_location: text(payload.pickup_location, origin.name),
      name: origin.name,
      email: origin.email,
      phone: origin.phone,
      address: origin.address,
      address_2: origin.address2,
      city: origin.city,
      state: origin.state,
      pin_code: origin.pincode,
      gstin: text(payload.gstin),
    })
  }

  private parseCreated(json: any, fallbackId: string, label: string): EasyShipCreateResult {
    const payload = payloadOf(json)
    const awb = text(payload.awb_code || payload.awb || payload.tracking_number || json?.awb_code)
    const shipmentId = text(payload.shipment_id || json?.shipment_id) || awb || null
    const orderId = text(payload.order_id || json?.order_id, fallbackId)
    if (!awb && !shipmentId) {
      throw new Error(`Velocity ${label} did not return a shipment: ${errorMessage(json, "unknown response")}`)
    }
    return {
      order_id: orderId,
      shipment_id: shipmentId,
      awb: awb || null,
      label_url: text(payload.label_url || json?.label_url) || null,
      tracking_url: awb ? this.trackingUrlForAwb(awb) : null,
      raw: json,
    }
  }

  private bookingItems(payload: Record<string, unknown>, fallbackName: string) {
    const rows = itemRows(payload, fallbackName)
    return { order_items: rows, items: rows }
  }

  async createForwardShipment(payload: Record<string, unknown>) {
    const { origin, destination } = forwardAddresses(payload)
    const pkg = packageOf(payload)
    const value = Math.max(1, Math.round(orderValue(payload) * 100) / 100)
    const cod = isCodPayment(payload)
    const orderId = text(payload.order_id, `OWEG-${Date.now()}`).slice(0, 50)
    const warehouseId = await this.resolveWarehouseId(payload, origin)
    const carrierId = text(payload.courier_service)
    const items = this.bookingItems(payload, "Products")

    const json = await this.call("forward shipment", "/custom/api/v1/forward-order-orchestration", {
      method: "POST",
      body: JSON.stringify({
        order_id: orderId,
        external_id: orderId,
        order_date: orderDate(payload.order_date),
        billing_customer_name: destination.name,
        billing_last_name: "",
        billing_address: destination.address || "Address",
        billing_address_2: destination.address2 || "",
        billing_city: destination.city,
        billing_pincode: destination.pincode,
        billing_state: destination.state,
        billing_country: destination.country || "India",
        billing_email: destination.email || undefined,
        billing_phone: phone10(destination.phone),
        shipping_is_billing: true,
        print_label: true,
        ...items,
        payment_method: paymentMethod(cod),
        sub_total: value,
        cod_collectible: cod ? value : 0,
        length: pkg.length,
        breadth: pkg.breadth,
        height: pkg.height,
        weight: pkg.weight,
        warehouse_id: warehouseId,
        pickup_location: warehouseId,
        ...(carrierId ? { carrier_id: carrierId } : {}),
      }),
    })
    return this.parseCreated(json, orderId, "forward shipment")
  }

  async createReversePickup(payload: Record<string, unknown>) {
    const { customer, vendor } = reverseAddresses(payload)
    const pkg = packageOf(payload)
    const value = Math.max(1, Math.round(orderValue(payload) * 100) / 100)
    const orderId = text(payload.order_id, `OWEG-RET-${Date.now()}`).slice(0, 50)
    const warehouseId = await this.resolveWarehouseId(payload, vendor)
    const carrierId = text(payload.courier_service)
    const items = this.bookingItems(payload, "Return Item")

    const json = await this.call("reverse pickup", "/custom/api/v2/reverse-order-orchestration", {
      method: "POST",
      body: JSON.stringify({
        order_id: orderId,
        external_id: orderId,
        order_date: orderDate(payload.order_date),
        pickup_customer_name: customer.name,
        pickup_last_name: "",
        pickup_address: customer.address || "Address",
        pickup_address_2: customer.address2 || "",
        pickup_city: customer.city,
        pickup_state: customer.state,
        pickup_country: customer.country || "India",
        pickup_pincode: customer.pincode,
        pickup_email: customer.email || undefined,
        pickup_phone: phone10(customer.phone),
        shipping_customer_name: vendor.name,
        shipping_address: vendor.address || "Address",
        shipping_address_2: vendor.address2 || "",
        shipping_city: vendor.city,
        shipping_state: vendor.state,
        shipping_country: vendor.country || "India",
        shipping_pincode: vendor.pincode,
        shipping_email: vendor.email || undefined,
        shipping_phone: phone10(vendor.phone),
        ...items,
        payment_method: "PREPAID",
        sub_total: value,
        length: pkg.length,
        breadth: pkg.breadth,
        height: pkg.height,
        weight: pkg.weight,
        warehouse_id: warehouseId,
        request_pickup: true,
        ...(carrierId ? { carrier_id: carrierId } : {}),
      }),
    })
    return this.parseCreated(json, orderId, "reverse pickup")
  }

  async assignAwb(shipmentId: string | number, _courierId: number) {
    const json = await this.call("assign courier", "/custom/api/v1/forward-order-shipment", {
      method: "POST",
      body: JSON.stringify({
        shipment_id: String(shipmentId),
        carrier_id: "",
      }),
    })
    const payload = payloadOf(json)
    const awb = text(payload.awb_code || payload.awb || json?.awb_code)
    return { awb: awb || null, raw: json }
  }

  async trackByAwb(awb: string) {
    const json = await this.call("tracking", "/custom/api/v1/order-tracking", {
      method: "POST",
      body: JSON.stringify({ awbs: [awb] }),
    })
    const entry = json?.result?.[awb] || (json?.result && typeof json.result === "object" ? Object.values(json.result)[0] : null)
    const tracking = (entry as any)?.tracking_data || {}
    const rows = Array.isArray(tracking.shipment_track) ? tracking.shipment_track : []
    const activities = Array.isArray(tracking.shipment_track_activities) ? tracking.shipment_track_activities : []
    const current = text(tracking.shipment_status || rows[0]?.current_status, "unknown")
    return {
      current_status: current,
      status: current,
      tracking_url: text(tracking.track_url) || this.trackingUrlForAwb(awb),
      tracking_data: {
        courier_name: text(rows[0]?.courier_name, "Velocity"),
        shipment_track: [
          {
            awb_code: awb,
            current_status: current,
            courier_name: text(rows[0]?.courier_name, "Velocity"),
          },
        ],
        shipment_track_activities: activities.map((event: any) => ({
          status: event.status || event.activity,
          activity: event.activity,
          location: event.location,
          date: event.date,
        })),
        label_url: text(tracking.label_url) || null,
        track_url: text(tracking.track_url) || this.trackingUrlForAwb(awb),
      },
      raw: json,
    }
  }

  async cancelOrders(ids: string[]) {
    const awbs = ids.map((value) => text(value)).filter(Boolean)
    if (!awbs.length) throw new Error("Velocity cancel requires an AWB")
    const json = await this.call("cancel", "/custom/api/v1/cancel-order", {
      method: "POST",
      body: JSON.stringify({
        awbs,
        shipment_awb: awbs[0],
      }),
    })
    return { cancelled: awbs, raw: json }
  }

  trackingUrlForAwb(awb: string) {
    return `https://www.velocityshipping.in/track/${encodeURIComponent(awb)}`
  }
}

export function resetVelocityWarehouseCache() {
  warehouseCache.clear()
}
