import type {
  EasyShipCourier,
  EasyShipCreateResult,
  EasyShipPickupAddress,
  EasyShipProvider,
  EasyShipServiceabilityInput,
} from "./types"
import {
  addressFrom,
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

const DEFAULT_BASE = "https://app.elite.ekartlogistics.in"

type TokenCache = { token: string; type: string; expiresAt: number; key: string }
let tokenCache: TokenCache | null = null

function baseUrl() {
  return String(process.env.EKART_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "")
}

function credentials() {
  return {
    clientId: text(process.env.EKART_CLIENT_ID),
    username: text(process.env.EKART_USERNAME),
    password: text(process.env.EKART_PASSWORD),
  }
}

function serviceFromCourier(payload: Record<string, unknown>): "SURFACE" | "EXPRESS" {
  const explicit = text(payload.courier_service).toUpperCase()
  if (explicit === "SURFACE" || explicit === "EXPRESS") return explicit
  const name = text(payload.courier_name || payload.logistics).toUpperCase()
  return name.includes("EXPRESS") ? "EXPRESS" : "SURFACE"
}

function ekartLocation(address: ShipmentAddress, alias?: string) {
  if (alias) return { name: alias }
  const phone = Number(phone10(address.phone))
  return {
    name: address.name.slice(0, 80),
    phone: Number.isFinite(phone) && phone >= 1000000000 ? phone : undefined,
    address: [address.address, address.address2].filter(Boolean).join(", ").slice(0, 250) || "Address",
    city: address.city || undefined,
    state: address.state || undefined,
    country: "India",
    pin: Number(address.pincode),
  }
}

export class EkartProvider implements EasyShipProvider {
  readonly name = "ekart" as const
  readonly displayName = "Ekart"

  private assertConfigured() {
    const { clientId, username, password } = credentials()
    if (!clientId || !username || !password) {
      throw new Error(
        "Ekart is not configured. Set EKART_CLIENT_ID, EKART_USERNAME and EKART_PASSWORD from Ekart Elite → Settings → API Settings."
      )
    }
  }

  private async token(): Promise<string> {
    this.assertConfigured()
    const { clientId, username, password } = credentials()
    const key = `${baseUrl()}|${clientId}|${username}`
    if (tokenCache && tokenCache.key === key && tokenCache.expiresAt > Date.now() + 60_000) {
      return `${tokenCache.type} ${tokenCache.token}`
    }
    const json = await requestJson(
      "Ekart authentication",
      `${baseUrl()}/integrations/v2/auth/token/${encodeURIComponent(clientId)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      }
    )
    if (!json?.access_token) throw new Error("Ekart authentication did not return an access token")
    const expiresIn = Number(json.expires_in)
    tokenCache = {
      token: String(json.access_token),
      type: text(json.token_type, "Bearer"),
      expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
      key,
    }
    return `${tokenCache.type} ${tokenCache.token}`
  }

  private async call(label: string, path: string, init: RequestInit = {}) {
    const authorization = await this.token()
    return requestJson(`Ekart ${label}`, `${baseUrl()}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization,
        ...(init.headers || {}),
      },
    })
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    const weightGrams = Math.max(1, Math.round(positive(input.weight, 0.5) * 1000))
    const invoice = positive(input.declared_value, 500)
    const paymentType = input.is_return ? "Prepaid" : input.cod ? "COD" : "Prepaid"
    const body = {
      // Reverse booking treats pickup_location as the seller and drop_location as the customer.
      pickupPincode: pin(input.is_return ? input.delivery_postcode : input.pickup_postcode),
      dropPincode: pin(input.is_return ? input.pickup_postcode : input.delivery_postcode),
      length: String(Math.max(1, Math.ceil(positive(input.length, 10)))),
      width: String(Math.max(1, Math.ceil(positive(input.breadth, 10)))),
      height: String(Math.max(1, Math.ceil(positive(input.height, 10)))),
      weight: String(weightGrams),
      paymentType,
      invoiceAmount: String(invoice),
      codAmount: String(input.cod && !input.is_return ? invoice : 0),
    }

    const services = ["SURFACE", "EXPRESS"] as const
    const responses = await Promise.all(
      services.map(async (serviceType) => {
        try {
          const json = await this.call("serviceability", "/data/v3/serviceability", {
            method: "POST",
            body: JSON.stringify({ ...body, serviceType }),
          })
          return { serviceType, json, error: null as string | null }
        } catch (error: any) {
          return { serviceType, json: null, error: String(error?.message || "serviceability failed") }
        }
      })
    )
    if (responses.every((response) => response.error)) {
      throw new Error(responses.map((response) => response.error).filter(Boolean).join("; "))
    }

    const couriers: EasyShipCourier[] = []
    let json: any = responses.map((response) => response.json)
    for (const response of responses) {
      if (response.error) continue
      const data = response.json
      const rows: any[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.serviceability)
            ? data.serviceability
            : []
    for (const row of rows) {
      if (!row || typeof row !== "object") continue
      const group = text(row.courierGroup || row.courier_group || row.courier, "Ekart")
      const reported = text(row.serviceType || row.service_type)
      const service = /express/i.test(reported || group)
        ? "EXPRESS"
        : reported
          ? "SURFACE"
          : response.serviceType
      const forward = row.forwardDeliveredCharges || {}
      const reverse = row.reverseDeliveredCharges || {}
      const total = input.is_return
        ? money(reverse.totalReverseDeliveredCharges)
        : money(forward.totalForwardDeliveredEstimate)
      const freight = input.is_return ? money(reverse.reverseFreight) : money(forward.forwardFreight)
      if (input.is_return && total == null && reverse.totalReverseDeliveredCharges == null && !row.reverseDeliveredCharges) {
        continue
      }
      const tat = row.tat || {}
      const etd =
        tat.min != null && tat.max != null
          ? `${tat.min}-${tat.max} day(s)`
          : tat.max != null
            ? `${tat.max} day(s)`
            : null
      const name = group.toLowerCase().includes(service.toLowerCase()) ? group : `${group} ${service === "EXPRESS" ? "Express" : "Surface"}`
      couriers.push(
        courierBase({
          courier_id: stableProviderCourierId("ekart", `${name}:${service}:${input.is_return ? "r" : "f"}`),
          courier_name: input.is_return ? `${name} Reverse` : name,
          rate: total,
          freight_charge: freight,
          cod_charges: input.is_return ? null : money(forward.codCharges),
          gst_amount: input.is_return ? money(reverse.reverseTotalTax) : money(forward.deliveredTotalTax),
          rto_charges: money(row.rtoDeliveredCharges?.totalRTODeliveredEstimate),
          etd,
          cod: input.cod === true,
          is_surface: service === "SURFACE",
          courier_service: service,
          courier_carrier: "ekart",
        })
      )
    }
    }

    // Keep one option per displayed service when Ekart repeats the same group.
    const unique = new Map<string, EasyShipCourier>()
    for (const courier of couriers) {
      const key = `${courier.courier_name}|${courier.courier_service}`
      if (!unique.has(key)) unique.set(key, courier)
    }
    const list = [...unique.values()].sort((a, b) => (a.rate ?? 1e9) - (b.rate ?? 1e9))
    if (!list.length) {
      const err = new Error(
        `No Ekart couriers serviceable for ${input.pickup_postcode} → ${input.delivery_postcode}.`
      ) as Error & { code?: string }
      err.code = "PINCODE_NOT_SERVICEABLE"
      throw err
    }
    return { couriers: list, rawAvailableCount: list.length, raw: json }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    const alias = `oweg-${address.pickup_location}`.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)
    const listed = await this.call("addresses", "/api/v2/addresses", { method: "GET" })
    const addresses: any[] = Array.isArray(listed) ? listed : Array.isArray(listed?.data) ? listed.data : []
    const wantedPin = pin(address.pin_code)
    const match =
      addresses.find((row) => text(row.alias).toLowerCase() === alias.toLowerCase()) ||
      addresses.find((row) => {
        const rowPin = pin(row.pincode || row.pin)
        const line = text(row.address_line1 || row.address).toLowerCase()
        return rowPin === wantedPin && line && text(address.address).toLowerCase().includes(line.slice(0, 20))
      }) ||
      (addresses.length === 1 && pin(addresses[0].pincode || addresses[0].pin) === wantedPin ? addresses[0] : null)

    if (match?.alias) {
      return { pickup_location: String(match.alias), pin_code: wantedPin }
    }

    const created = await this.call("address registration", "/api/v2/address", {
      method: "POST",
      body: JSON.stringify({
        alias,
        phone: Number(phone10(address.phone)),
        address_line1: address.address,
        address_line2: address.address_2 || undefined,
        pincode: Number(wantedPin),
        city: address.city,
        state: address.state,
        country: "India",
      }),
    })
    if (created?.status === false) {
      throw new Error(`Ekart could not register pickup address: ${text(created.remark, "address rejected")}`)
    }
    return { pickup_location: text(created?.alias, alias), pin_code: wantedPin }
  }

  private shipmentBody(
    payload: Record<string, unknown>,
    reverse: boolean
  ) {
    const pkg = packageOf(payload)
    const items = itemsOf(payload)
    const value = Math.max(1, orderValue(payload))
    const cod = !reverse && isCodPayment(payload)
    const orderNumber = text(payload.order_id, `OWEG-${Date.now()}`).slice(0, 50)
    const invoiceDate = text(payload.order_date, new Date().toISOString()).slice(0, 10)
    const description = items.map((item) => item.name).join(", ").slice(0, 200) || "Products"
    const quantity = items.reduce((sum, item) => sum + item.quantity, 0) || 1

    let customer: ShipmentAddress
    let seller: ShipmentAddress
    let sellerAlias = ""
    if (reverse) {
      const addresses = reverseAddresses(payload)
      customer = addresses.customer
      seller = addresses.vendor
      sellerAlias = text(payload.vendor_pickup_alias)
    } else {
      const addresses = forwardAddresses(payload)
      seller = addresses.origin
      customer = addresses.destination
      sellerAlias = text(payload.pickup_location)
      if (/^ITLWH:/i.test(sellerAlias) || sellerAlias.startsWith("v-")) sellerAlias = ""
      if (payload.pickup_alias) sellerAlias = text(payload.pickup_alias)
    }

    const pickup = payload.pickup_address as Record<string, unknown> | undefined
    const gstin = text(payload.gstin || pickup?.gstin || process.env.EKART_SELLER_GSTIN)

    return {
      tax_value: 0,
      seller_name: seller.name.slice(0, 80),
      seller_address: [seller.address, seller.address2, seller.city, seller.state, seller.pincode].filter(Boolean).join(", "),
      seller_gst_tin: gstin,
      seller_gst_amount: 0,
      consignee_gst_amount: 0,
      order_number: orderNumber,
      invoice_number: orderNumber,
      invoice_date: invoiceDate,
      consignee_name: customer.name.slice(0, 80),
      consignee_alternate_phone: phone10(customer.phone),
      payment_mode: reverse ? "Pickup" : cod ? "COD" : "Prepaid",
      category_of_goods: text(process.env.EKART_CATEGORY_OF_GOODS, "Others"),
      products_desc: description,
      total_amount: value,
      cod_amount: cod ? Math.min(value, 49999) : 0,
      taxable_amount: value,
      commodity_value: String(value),
      return_reason: reverse ? text(payload.reason, "Customer return") : "",
      quantity,
      weight: Math.max(1, Math.round(pkg.weight * 1000)),
      length: Math.max(1, Math.round(pkg.length)),
      height: Math.max(1, Math.round(pkg.height)),
      width: Math.max(1, Math.round(pkg.breadth)),
      service: serviceFromCourier(payload),
      // Ekart reverse keeps drop_location as the customer and pickup_location as the seller.
      drop_location: ekartLocation(customer),
      pickup_location: ekartLocation(seller, sellerAlias || undefined),
      return_location: ekartLocation(seller, sellerAlias || undefined),
      items: items.map((item) => ({
        product_name: item.name.slice(0, 120),
        sku: item.sku.slice(0, 60),
        quantity: item.quantity,
        taxable_value: Math.max(1, item.price),
        description: item.name.slice(0, 120),
      })),
    }
  }

  private parseCreate(json: any, fallbackId: string): EasyShipCreateResult {
    if (json?.status === false) {
      throw new Error(`Ekart shipment rejected: ${text(json?.remark || json?.message, "request rejected")}`)
    }
    const trackingId = text(json?.tracking_id || json?.data?.tracking_id)
    if (!trackingId) {
      throw new Error(`Ekart shipment did not return a tracking id: ${text(json?.remark || json?.message, "unknown response")}`)
    }
    const trackingUrl = this.trackingUrlForAwb(trackingId)
    return {
      order_id: text(json?.channelId || json?.barcodes?.order, fallbackId),
      shipment_id: trackingId,
      awb: trackingId,
      label_url: trackingUrl,
      tracking_url: trackingUrl,
      raw: json,
    }
  }

  async createForwardShipment(payload: Record<string, unknown>) {
    const json = await this.call("create shipment", "/api/v1/package/create", {
      method: "PUT",
      body: JSON.stringify(this.shipmentBody(payload, false)),
    })
    return this.parseCreate(json, text(payload.order_id))
  }

  async createReversePickup(payload: Record<string, unknown>) {
    const json = await this.call("reverse pickup", "/api/v1/package/create", {
      method: "PUT",
      body: JSON.stringify(this.shipmentBody(payload, true)),
    })
    return this.parseCreate(json, text(payload.order_id))
  }

  async assignAwb() {
    return { awb: null, raw: { skipped: true, reason: "Ekart assigns the tracking id when the shipment is created" } }
  }

  async trackByAwb(awb: string) {
    const json = await requestJson("Ekart tracking", `${baseUrl()}/api/v1/track/${encodeURIComponent(awb)}`)
    const track = json?.track || {}
    const current = text(track.status, "unknown")
    const details: any[] = Array.isArray(track.details) ? track.details : []
    return {
      current_status: current,
      status: current,
      ndr_reason: track.ndrStatus || null,
      tracking_data: {
        courier_name: "Ekart",
        shipment_track: [{ awb_code: awb, current_status: current, courier_name: "Ekart" }],
        shipment_track_activities: details.map((item) => ({
          status: item.status,
          activity: item.desc,
          location: item.location,
          date: item.ctime ? new Date(Number(item.ctime)).toISOString() : null,
        })),
      },
      raw: json,
    }
  }

  async cancelOrders(ids: string[]) {
    const results: any[] = []
    for (const id of ids.map((value) => text(value)).filter(Boolean)) {
      const json = await this.call("cancel", `/api/v1/package/cancel?tracking_id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      })
      const rows: any[] = Array.isArray(json?.data) ? json.data : [json]
      const rejected = rows.find((row) => row?.status === false)
      if (rejected && !/already cancel/i.test(text(rejected.remark))) {
        throw new Error(`Ekart cancel failed for ${id}: ${text(rejected.remark, "cancellation rejected")}`)
      }
      results.push(json)
    }
    return { cancelled: ids, raw: results }
  }

  trackingUrlForAwb(awb: string) {
    return `https://app.elite.ekartlogistics.in/track/${encodeURIComponent(awb)}`
  }
}

export function resetEkartTokenCache() {
  tokenCache = null
}

export { addressFrom }
