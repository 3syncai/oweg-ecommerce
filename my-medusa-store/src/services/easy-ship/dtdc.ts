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
  requestJson,
  reverseAddresses,
  stableProviderCourierId,
  text,
  type ShipmentAddress,
} from "./provider-http"

function baseUrl() {
  return String(process.env.DTDC_BASE_URL || "https://dtdcapi.shipsy.io").replace(/\/+$/, "")
}

function apiKey() {
  return text(process.env.DTDC_API_KEY)
}

function customerCode() {
  return text(process.env.DTDC_CUSTOMER_CODE)
}

function serviceTypes(reverse: boolean): string[] {
  const raw = reverse
    ? process.env.DTDC_REVERSE_SERVICE_TYPES || process.env.DTDC_SERVICE_TYPES
    : process.env.DTDC_SERVICE_TYPES
  const list = String(raw || "B2C PRIORITY,B2C SMART EXPRESS,B2C GROUND ECONOMY")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
  return [...new Set(list)]
}

function dtdcAddress(address: ShipmentAddress) {
  if (!address.name || !/^\d{10}$/.test(address.phone) || !address.address || !/^\d{6}$/.test(address.pincode) || !address.city || !address.state) {
    throw new Error("DTDC requires a complete name, phone, address, city, state and pincode for both addresses")
  }
  return {
    name: address.name.slice(0, 80),
    phone: address.phone,
    alternate_phone: address.phone || "",
    address_line_1: address.address,
    address_line_2: address.address2,
    pincode: address.pincode,
    city: address.city,
    state: address.state,
    country: "India",
    email: address.email || undefined,
  }
}

function configuredRate(service: string, weightKg: number, reverse: boolean): number | null {
  // Optional contract rate card: {"B2C PRIORITY":[{"upto_kg":0.5,"rate":45},{"upto_kg":1,"rate":70}]}
  const raw = reverse ? process.env.DTDC_REVERSE_RATE_CARD || process.env.DTDC_RATE_CARD : process.env.DTDC_RATE_CARD
  if (!raw) return null
  try {
    const card = JSON.parse(raw)
    const bands = card?.[service]
    if (!Array.isArray(bands)) return null
    const sorted = [...bands].sort((a, b) => Number(a.upto_kg) - Number(b.upto_kg))
    const band = sorted.find((item) => weightKg <= Number(item.upto_kg))
    return money(band?.rate)
  } catch {
    return null
  }
}

export class DtdcProvider implements EasyShipProvider {
  readonly name = "dtdc" as const
  readonly displayName = "DTDC"

  private headers() {
    if (!apiKey() || !customerCode()) {
      throw new Error("DTDC is not configured. Set DTDC_API_KEY and DTDC_CUSTOMER_CODE from your DTDC account.")
    }
    return { "api-key": apiKey(), "content-type": "application/json", accept: "application/json" }
  }

  private consignment(input: {
    service: string
    reverse: boolean
    weight: number
    length: number
    breadth: number
    height: number
    value: number
    cod: boolean
    origin: ShipmentAddress
    destination: ShipmentAddress
    reference?: string
    description?: string
  }) {
    return {
      customer_code: customerCode(),
      customer_reference_number: input.reference || "",
      service_type_id: input.service,
      load_type: "NON-DOCUMENT",
      description: input.description || "Products",
      consignment_type: input.reverse ? "reverse" : "forward",
      dimension_unit: "cm",
      length: String(input.length),
      width: String(input.breadth),
      height: String(input.height),
      weight_unit: "kg",
      weight: String(input.weight),
      declared_value: String(input.value),
      invoice_amount: String(input.value),
      cod_amount: input.cod ? String(input.value) : "0",
      cod_collection_mode: input.cod ? "cash" : "",
      num_pieces: 1,
      commodity_id: text(process.env.DTDC_COMMODITY_ID, "99"),
      origin_details: dtdcAddress(input.origin),
      destination_details: dtdcAddress(input.destination),
      return_details: dtdcAddress(input.reverse ? input.destination : input.origin),
    }
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    this.headers()
    const reverse = input.is_return === true
    const weight = Math.max(Number(input.weight) || 0, (Number(input.length) || 0) * (Number(input.breadth) || 0) * (Number(input.height) || 0) / 5000)
    if (weight <= 0) throw new Error("DTDC package weight is required")
    if (!/^\d{6}$/.test(input.pickup_postcode) || !/^\d{6}$/.test(input.delivery_postcode)) throw new Error("DTDC requires valid six-digit pincodes")
    const json = await requestJson("DTDC pincode serviceability", "https://smarttrack-ctbsplus.dtdc.com/ratecalapi/PincodeApiCall", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgPincode: input.pickup_postcode, desPincode: input.delivery_postcode }),
    })
    const flags = json?.SERV_LIST?.[0]
    if (!flags || typeof flags !== "object") throw new Error("DTDC did not return serviceability flags")
    const allowed = input.cod && !reverse ? flags.b2C_COD_Serviceable : flags.b2C_SERVICEABLE
    if (String(allowed || "").toUpperCase() !== "YES") return { couriers: [], rawAvailableCount: 0 }
    if (reverse && !text(process.env.DTDC_REVERSE_SERVICE_TYPES)) throw new Error("Configure DTDC_REVERSE_SERVICE_TYPES for reverse pickups")
    const couriers: EasyShipCourier[] = serviceTypes(reverse).map((service) => {
      const rate = configuredRate(service, weight, reverse)
      return courierBase({
        courier_id: stableProviderCourierId("dtdc", `${service}:${reverse ? "r" : "f"}`),
        courier_name: `DTDC ${service}${reverse ? " Reverse" : ""}`,
        rate, freight_charge: rate, cod: input.cod === true,
        is_surface: /ground|economy|surface/i.test(service),
        courier_service: service, courier_carrier: "dtdc",
        rate_source: rate != null ? "contract" : null,
      })
    })
    couriers.sort((a, b) => (a.rate ?? 1e9) - (b.rate ?? 1e9))
    return { couriers, rawAvailableCount: couriers.length }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    return { pickup_location: address.pickup_location, pin_code: address.pin_code }
  }

  private serviceOf(payload: Record<string, unknown>, reverse: boolean) {
    const explicit = text(payload.courier_service)
    if (explicit) return explicit
    const name = text(payload.courier_name).replace(/^DTDC\s+/i, "").replace(/\s+Reverse$/i, "").trim()
    if (name && serviceTypes(reverse).some((service) => service.toLowerCase() === name.toLowerCase())) return name
    return serviceTypes(reverse)[0]
  }

  private async create(payload: Record<string, unknown>, reverse: boolean): Promise<EasyShipCreateResult> {
    if (String(process.env.DTDC_BOOKING_ENABLED || "").trim().toLowerCase() === "false") {
      throw new Error("DTDC booking is disabled. Set DTDC_BOOKING_ENABLED=true to allow DTDC bookings.")
    }
    const pkg = packageOf(payload)
    let origin: ShipmentAddress
    let destination: ShipmentAddress
    if (reverse) {
      const addresses = reverseAddresses(payload)
      origin = addresses.customer
      destination = addresses.vendor
    } else {
      const addresses = forwardAddresses(payload)
      origin = addresses.origin
      destination = addresses.destination
    }
    const items = itemsOf(payload)
    const reference = text(payload.order_id, `OWEG-${Date.now()}`).slice(0, 50)
    const body = this.consignment({
      service: this.serviceOf(payload, reverse),
      reverse,
      weight: pkg.weight,
      length: pkg.length,
      breadth: pkg.breadth,
      height: pkg.height,
      value: orderValue(payload),
      cod: !reverse && isCodPayment(payload),
      origin,
      destination,
      reference,
      description: items.map((item) => item.name).join(", ").slice(0, 200) || "Products",
    })
    const path = text(process.env.DTDC_CREATE_PATH, "/api/customer/integration/consignment/softdata")
    const json = await requestJson("DTDC booking", `${baseUrl()}${path}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ consignments: [body] }),
    })
    const rows: any[] = Array.isArray(json?.data) ? json.data : []
    const row = rows[0] || {}
    if (rows.length !== 1 || row.success !== true || json?.success === false) {
      throw new Error(`DTDC booking failed: ${text(row.message || row.reason || json?.message, "shipment rejected")}`)
    }
    const awb = text(row.reference_number || row.awb_number || json?.reference_number)
    if (!awb) throw new Error(`DTDC booking did not return a reference number: ${text(row.message || json?.message, "unknown response")}`)
    return {
      order_id: reference,
      shipment_id: awb,
      awb,
      label_url: null,
      tracking_url: this.trackingUrlForAwb(awb),
      raw: json,
    }
  }

  createForwardShipment(payload: Record<string, unknown>) {
    return this.create(payload, false)
  }

  createReversePickup(payload: Record<string, unknown>) {
    return this.create(payload, true)
  }

  async assignAwb() {
    return { awb: null, raw: { skipped: true, reason: "DTDC assigns the reference number when the consignment is created" } }
  }

  async trackByAwb(awb: string) {
    const token = text(process.env.DTDC_TRACKING_TOKEN)
    if (!token) throw new Error("DTDC_TRACKING_TOKEN is required for tracking")
    const trackingBase = text(process.env.DTDC_TRACKING_BASE_URL, baseUrl().includes("demo")
      ? "https://dtdcstagingapi.dtdc.com/dtdc-tracking-api/dtdc-api"
      : "https://blktracksvc.dtdc.com/dtdc-api").replace(/\/+$/, "")
    const json = await requestJson(
      "DTDC tracking",
      `${trackingBase}/rest/JSONCnTrk/getTrackDetails`,
      { method: "POST", headers: { "X-Access-Token": token, "Content-Type": "application/json" }, body: JSON.stringify({ trkType: "cnno", strcnno: awb, addtnlDtl: "Y" }) }
    )
    const current = text(json?.trackHeader?.strStatus || json?.TrackHeader?.strStatus, "unknown")
    const events: any[] = Array.isArray(json?.trackDetails) ? json.trackDetails : Array.isArray(json?.TrackDetails) ? json.TrackDetails : []
    return {
      current_status: current,
      status: current,
      tracking_data: {
        courier_name: "DTDC",
        shipment_track: [{ awb_code: awb, current_status: current, courier_name: "DTDC" }],
        shipment_track_activities: events.map((event) => ({
          status: event.strAction || event.strScan,
          activity: event.strAction || event.strScan,
          location: event.strOrigin || event.strLocation,
          date: [event.strActionDate, event.strActionTime].filter(Boolean).join(" ") || null,
        })),
      },
      raw: json,
    }
  }

  async cancelOrders(ids: string[]) {
    const awbs = ids.map((value) => text(value)).filter(Boolean)
    const json = await requestJson("DTDC cancel", `${baseUrl()}/api/customer/integration/consignment/cancel`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ AWBNo: awbs, customerCode: customerCode() }),
    })
    if (json?.success !== true || (Array.isArray(json?.failures) && json.failures.length > 0)) {
      const failures: any[] = Array.isArray(json.failures) ? json.failures : []
      const message = failures.map((failure) => text(failure.message || failure.reason)).filter(Boolean).join("; ")
      throw new Error(`DTDC cancel failed: ${message || "cancellation not confirmed"}`)
    }
    return { cancelled: awbs, raw: json }
  }

  trackingUrlForAwb(awb: string) {
    return `https://www.dtdc.in/tracking.asp?strCnno=${encodeURIComponent(awb)}`
  }
}
