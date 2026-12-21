import type { EasyShipCreateResult, EasyShipPickupAddress, EasyShipProvider, EasyShipServiceabilityInput } from "./types"
import { courierBase, money, requestJson, stableProviderCourierId, text } from "./provider-http"

/** Velocity Shipping's custom API; weights in the rates endpoint are grams. */
export class VelocityProvider implements EasyShipProvider {
  readonly name = "velocity" as const
  readonly displayName = "Velocity"

  private async call(path: string, body: unknown) {
    const token = text(process.env.VELOCITY_API_TOKEN)
    if (!token) throw new Error("Velocity is not configured. Set VELOCITY_API_TOKEN")
    const base = text(process.env.VELOCITY_BASE_URL, "https://shazam.velocity.in").replace(/\/+$/, "")
    const response = await requestJson("Velocity", `${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    })
    if (response?.status === 0 || /^(error|failed|failure)$/i.test(String(response?.status || ""))) {
      throw new Error(`Velocity: ${text(response?.message, "request rejected")}`)
    }
    return response
  }

  async listCouriers(input: EasyShipServiceabilityInput) {
    const reverse = input.is_return === true
    const weight = Number(input.weight), length = Number(input.length), width = Number(input.breadth), height = Number(input.height)
    if (![weight, length, width, height].every((v) => Number.isFinite(v) && v > 0)) throw new Error("Velocity requires package weight and dimensions")
    if (!/^\d{6}$/.test(input.pickup_postcode) || !/^\d{6}$/.test(input.delivery_postcode)) throw new Error("Velocity requires valid six-digit pincodes")
    if (!reverse && input.cod && !(Number(input.declared_value) > 0)) throw new Error("Velocity COD rates require the shipment value")
    const json = await this.call("/custom/api/v1/rates", {
      journey_type: reverse ? "return" : "forward", origin_pincode: input.pickup_postcode, destination_pincode: input.delivery_postcode,
      dead_weight: Math.round(weight * 1000), length, width, height,
      ...(reverse ? { qc_applicable: false } : { payment_method: input.cod ? "cod" : "prepaid", ...(input.cod ? { shipment_value: Number(input.declared_value) } : {}) }),
    })
    if (json?.status !== "SUCCESS" || !Array.isArray(json?.result?.serviceable_couriers)) throw new Error("Velocity returned an invalid rates response")
    const couriers = json.result.serviceable_couriers.flatMap((row: any) => {
      const carrier = text(row?.carrier_id), name = text(row?.carrier_name)
      if (!carrier || !name || (row.status && row.status !== "active")) return []
      const charges = row.charges || {}
      const total = money(reverse ? charges.total_return_charges : charges.total_forward_charges)
      const fee = money(row.platform_fee) ?? 0
      const rate = total == null ? null : Math.round((total + fee) * 100) / 100
      return [courierBase({ courier_id: stableProviderCourierId("velocity", carrier), courier_name: name, courier_carrier: carrier,
        rate, freight_charge: money(reverse ? charges.return_freight_charges : charges.forward_freight_charges),
        cod_charges: money(charges.cod_charges), rto_charges: money(charges.rto_charges),
        etd: row.expected_delivery?.delivery || null, cod: Boolean(input.cod), rate_source: "api" })]
    })
    return { couriers, rawAvailableCount: couriers.length }
  }

  async ensurePickup(address: EasyShipPickupAddress) {
    let map: Record<string, unknown>
    try { map = JSON.parse(process.env.VELOCITY_WAREHOUSE_MAP || "{}") } catch { throw new Error("VELOCITY_WAREHOUSE_MAP must be valid JSON") }
    const id = text(map[address.pickup_location])
    if (!id) throw new Error(`No Velocity warehouse mapped for ${address.pickup_location}; configure VELOCITY_WAREHOUSE_MAP`)
    return { pickup_location: `VELWH:${id}`, pin_code: address.pin_code }
  }

  private async create(payload: Record<string, unknown>, reverse: boolean): Promise<EasyShipCreateResult> {
    const warehouse = text(payload.pickup_location).replace(/^VELWH:/, "")
    const carrier = text(payload.courier_carrier)
    if (!text(payload.pickup_location).startsWith("VELWH:") || !warehouse) throw new Error("Velocity warehouse mapping is required")
    if (!carrier) throw new Error("Select a Velocity carrier from the current quote")
    const { pickup_location, pickup_pin_code, courier_carrier, courier_service, courier_id, courier_name, logistics, gstin, ...fields } = payload
    if (!reverse) delete fields.pickup_address
    const date = text(fields.order_date).replace("T", " ").slice(0, 16)
    const body = { ...fields, order_date: date.length === 10 ? `${date} 00:00` : date,
      warehouse_id: warehouse, carrier_id: carrier, request_pickup: true,
      payment_method: reverse ? "PREPAID" : String(payload.payment_method || "PREPAID").toUpperCase(),
      ...(!reverse && String(payload.payment_method).toUpperCase() === "COD" ? { cod_collectible: Number(payload.sub_total) } : {}) }
    const json = await this.call(reverse ? "/custom/api/v2/reverse-order-orchestration" : "/custom/api/v1/forward-order-orchestration", body)
    const result = json?.payload
    if (Number(json?.status) !== 1 || !result || !result.order_id || !result.shipment_id) throw new Error("Velocity did not confirm shipment creation; check Velocity before retrying")
    const awb = text(result.awb_code) || null
    return { order_id: result.order_id, shipment_id: result.shipment_id, awb,
      label_url: text(result.label_url) || null, tracking_url: awb ? this.trackingUrlForAwb(awb) : null, raw: json }
  }

  createForwardShipment(payload: Record<string, unknown>) { return this.create(payload, false) }
  createReversePickup(payload: Record<string, unknown>) { return this.create(payload, true) }
  async assignAwb() { return { awb: null, raw: { message: "Velocity orchestration assigns the carrier during creation" } } }

  async trackByAwb(awb: string) {
    const json = await this.call("/custom/api/v1/order-tracking", { awbs: [awb] })
    const data = json?.result?.[awb]?.tracking_data
    if (!data) throw new Error("Velocity did not return tracking data for this AWB")
    return { current_status: data.shipment_status || null, tracking_data: data, raw: json }
  }

  async cancelOrders(ids: string[]) {
    const awbs = ids.map((id) => text(id)).filter(Boolean)
    if (!awbs.length || awbs.length > 50) throw new Error("Velocity cancellation requires 1–50 AWBs")
    const response = await this.call("/custom/api/v1/cancel-order", { awbs })
    if (!/in progress/i.test(text(response?.message))) throw new Error("Velocity did not confirm that cancellation was queued")
    return { pending: true, message: response.message }
  }

  trackingUrlForAwb(awb: string) { return `https://shipfastt.in/track/${encodeURIComponent(awb)}` }
}
