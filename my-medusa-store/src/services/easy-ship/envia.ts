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
  houseNumber,
  indianStateCode,
  isCodPayment,
  itemsOf,
  money,
  orderValue,
  packageOf,
  positive,
  requestJson,
  reverseAddresses,
  stableProviderCourierId,
  text,
  type ShipmentAddress,
} from "./provider-http"

function sandbox() {
  return /^(test|sandbox|dummy)$/i.test(text(process.env.ENVIA_MODE))
}

function apiBase() {
  return String(process.env.ENVIA_BASE_URL || (sandbox() ? "https://api-test.envia.com" : "https://api.envia.com")).replace(/\/+$/, "")
}

function queryBase() {
  return String(process.env.ENVIA_QUERIES_URL || (sandbox() ? "https://queries.test.envia.com" : "https://queries.envia.com")).replace(/\/+$/, "")
}

function token() {
  return text(process.env.ENVIA_API_TOKEN || process.env.ENVIA_TOKEN)
}

const SERVICE_SEPARATOR = " | "

export function encodeEnviaCourierName(carrier: string, service: string, description: string) {
  return [description || `${carrier} ${service}`, carrier, service].join(SERVICE_SEPARATOR)
}

export function decodeEnviaCourier(payload: Record<string, unknown>): { carrier: string; service: string } {
  const carrier = text(payload.courier_carrier)
  const service = text(payload.courier_service)
  if (carrier && service) return { carrier, service }
  const parts = text(payload.courier_name).split(SERVICE_SEPARATOR)
  if (parts.length >= 3) return { carrier: parts[parts.length - 2], service: parts[parts.length - 1] }
  throw new Error("Select an Envia courier service before booking")
}

function enviaAddress(address: ShipmentAddress) {
  return {
    name: address.name.slice(0, 80),
    company: address.name.slice(0, 80),
    email: address.email || undefined,
    phone: address.phone || "9999999999",
    street: [address.address, address.address2].filter(Boolean).join(", ") || "Address",
    number: houseNumber(address.address),
    city: address.city,
    state: indianStateCode(address.state),
    country: "IN",
    postalCode: address.pincode,
  }
}

function packages(payload: Record<string, unknown>, cod: boolean) {
  const pkg = packageOf(payload)
  const items = itemsOf(payload)
  const value = orderValue(payload)
  const content = items.map((item) => item.name).join(", ").slice(0, 200) || "Products"
  const pack: Record<string, unknown> = {
    content,
    amount: 1,
    type: "box",
    weight: pkg.weight,
    insurance: 0,
    declaredValue: value,
    weightUnit: "KG",
    lengthUnit: "CM",
    dimensions: { length: pkg.length, width: pkg.breadth, height: pkg.height },
    items: items.map((item) => ({
      description: item.name,
      quantity: item.quantity,
      price: item.price,
      sku: item.sku,
    })),
  }
  if (cod) {
    pack.additionalServices = [{ service: "cash_on_delivery", data: { amount: String(value) } }]
  }
  return [pack]
}

export class EnviaProvider implements EasyShipProvider {
  readonly name = "envia" as const
  readonly displayName = "Envia"

  private headers() {
    if (!token()) {
      throw new Error("Envia is not configured. Set ENVIA_API_TOKEN from your Envia account.")
    }
    return {
      authorization: `Bearer ${token()}`,
      "content-type": "application/json",
      accept: "application/json",
    }
  }

  private async post(label: string, base: string, path: string, body: unknown) {
    const json = await requestJson(`Envia ${label}`, `${base}${path}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    })
    if (String(json?.meta || "").toLowerCase() === "error") {
      const message = json?.error?.message || json?.message || "request rejected"
      throw new Error(`Envia ${label} failed: ${message}`)
    }
    return json
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    const origin = input.origin_address
    const destination = input.destination_address
    const body: Record<string, unknown> = {
      origin_zip: input.pickup_postcode,
      destination_zip: input.delivery_postcode,
      origin_country: "IN",
      destination_country: "IN",
      weight: positive(input.weight, 0.5),
      weight_unit: "kg",
      length: positive(input.length, 10),
      width: positive(input.breadth, 10),
      height: positive(input.height, 10),
      length_unit: "cm",
      declared_value: positive(input.declared_value, 500),
      currency: "INR",
      content: "Products",
    }
    if (origin?.city) body.origin_city = origin.city
    if (origin?.state) body.origin_state = indianStateCode(origin.state)
    if (destination?.city) body.destination_city = destination.city
    if (destination?.state) body.destination_state = indianStateCode(destination.state)
    if (input.cod && !input.is_return) {
      body.package_additional_services = [
        { service: "cash_on_delivery", data: { amount: String(positive(input.declared_value, 500)) } },
      ]
    }

    const json = await this.post("rates", queryBase(), "/ai/shipping/rate", body)
    const results: any[] = Array.isArray(json?.results) ? json.results : []
    const couriers: EasyShipCourier[] = []
    const failures: string[] = []

    const collect = (carrierName: string, row: any) => {
      if (!row || typeof row !== "object") return
      const carrier = text(row.carrier, carrierName)
      const service = text(row.service)
      if (!carrier || !service) return
      const currency = text(row.currency, "INR").toUpperCase()
      const price = currency === "INR" ? money(row.totalPrice) : null
      const description = text(row.serviceDescription, `${carrier} ${service}`)
      couriers.push(
        courierBase({
          courier_id: stableProviderCourierId("envia", `${carrier}:${service}`),
          courier_name: description,
          rate: price,
          freight_charge: price,
          cod_charges: money(row.cashOnDeliveryCommission),
          etd: row.deliveryEstimate ? String(row.deliveryEstimate) : null,
          cod: input.cod === true,
          is_surface: /surface|ground|economy/i.test(`${service} ${description}`),
          courier_carrier: carrier,
          courier_service: service,
          currency,
        })
      )
    }

    for (const result of results) {
      const data = result?.data
      if (String(data?.meta || "").toLowerCase() === "error" || result?.ok === false) {
        const message = data?.error?.message || result?.error?.message
        if (message) failures.push(`${text(result?.carrier, "carrier")}: ${message}`)
        continue
      }
      const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : Array.isArray(result?.rates) ? result.rates : []
      for (const row of rows) collect(text(result?.carrier), row)
    }

    if (!results.length && Array.isArray(json?.data)) {
      for (const row of json.data) collect(text(row?.carrier), row)
    }

    const seen = new Set<string>()
    const list = couriers
      .filter((courier) => {
        const key = `${courier.courier_carrier}:${courier.courier_service}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .sort((a, b) => (a.rate ?? 1e9) - (b.rate ?? 1e9))

    if (!list.length) {
      throw new Error(
        failures.length
          ? `Envia returned no rates. ${failures.slice(0, 3).join("; ")}`
          : `No Envia couriers available for ${input.pickup_postcode} → ${input.delivery_postcode}.`
      )
    }
    return { couriers: list, rawAvailableCount: list.length, raw: json }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    return { pickup_location: address.pickup_location, pin_code: address.pin_code }
  }

  private async generate(payload: Record<string, unknown>, reverse: boolean): Promise<EasyShipCreateResult> {
    const { carrier, service } = decodeEnviaCourier(payload)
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
    if (!origin.address || !origin.pincode || !destination.address || !destination.pincode) {
      throw new Error("Envia booking needs complete pickup and delivery addresses")
    }
    const json = await this.post("label", apiBase(), "/ship/generate/", {
      origin: enviaAddress(origin),
      destination: enviaAddress(destination),
      packages: packages(payload, !reverse && isCodPayment(payload)),
      shipment: { type: 1, carrier, service },
      settings: {
        printFormat: "PDF",
        printSize: "STOCK_4X6",
        currency: "INR",
        comments: reverse ? `Return ${text(payload.reason)}`.trim() : text(payload.order_id),
      },
    })
    const row = Array.isArray(json?.data) ? json.data[0] : json?.data || json
    const tracking = text(row?.trackingNumber)
    if (!tracking) throw new Error("Envia label response did not include a tracking number")
    return {
      order_id: row?.shipmentId ?? tracking,
      shipment_id: row?.shipmentId ?? tracking,
      awb: tracking,
      label_url: row?.label || null,
      tracking_url: row?.trackUrl || this.trackingUrlForAwb(tracking),
      raw: { ...json, envia_carrier: carrier },
    }
  }

  createForwardShipment(payload: Record<string, unknown>) {
    return this.generate(payload, false)
  }

  createReversePickup(payload: Record<string, unknown>) {
    return this.generate(payload, true)
  }

  async assignAwb() {
    return { awb: null, raw: { skipped: true, reason: "Envia assigns the tracking number when the label is created" } }
  }

  async trackByAwb(awb: string) {
    const json = await this.post("tracking", apiBase(), "/ship/generaltrack/", { trackingNumbers: [awb] })
    const row = Array.isArray(json?.data) ? json.data[0] : json?.data || {}
    const current = text(row?.status, "unknown")
    const events: any[] = Array.isArray(row?.eventHistory) ? row.eventHistory : []
    return {
      current_status: current,
      status: current,
      carrier: row?.carrier || null,
      tracking_data: {
        courier_name: row?.carrier || "Envia",
        shipment_track: [{ awb_code: awb, current_status: current, courier_name: row?.carrier || "Envia" }],
        shipment_track_activities: events.map((event) => ({
          status: event.event,
          activity: event.description,
          location: event.location,
          date: event.date,
        })),
      },
      raw: json,
    }
  }

  async cancelOrders(ids: string[]) {
    const results: any[] = []
    for (const id of ids.map((value) => text(value)).filter(Boolean)) {
      const tracking = await this.trackByAwb(id)
      const carrier = text((tracking as any).carrier)
      if (!carrier) throw new Error(`Envia cancellation needs the carrier for ${id}, and tracking did not return it`)
      const json = await this.post("cancel", apiBase(), "/ship/cancel/", { carrier, trackingNumber: id })
      const rows: any[] = Array.isArray(json?.data) ? json.data : []
      const failed = rows.find((row) => row?.error || row?.success === false)
      if (failed) throw new Error(`Envia cancel failed for ${id}: ${text(failed?.error?.message || failed?.message, "cancellation rejected")}`)
      results.push(json)
    }
    return { cancelled: ids, raw: results }
  }

  trackingUrlForAwb(awb: string) {
    return `https://envia.com/rastreo?label=${encodeURIComponent(awb)}&cntry_code=in`
  }
}
