import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import {
  calculateMarketplaceSettlementFromLines,
  parseLineGstRate,
} from "./vendor-marketplace-tax"
import {
  calculateVendorLedgerSettlement,
  overlaySaleDeductions,
  DEFAULT_PARTNER_COMMISSION_RATE,
  DEFAULT_PLATFORM_FEE_RATE,
  DEFAULT_SERVICE_GST_RATE,
} from "./vendor-ledger-settlement"
import { orderCustomerShipping } from "./order-customer-shipping"
import { readCancellationInfo } from "./order-cancel/metadata"
import { isAcceptanceOverdue, withRecoveredAcceptanceDeadline } from "./vendor-acceptance-deadline"

export type VendorOrderStage =
  | "to_accept"
  | "to_pack"
  | "to_dispatch"
  | "in_transit"
  | "delivered"
  | "cancelled"

export type VendorShippingMethod = "easy" | "self"

export type VendorSettlementRatesSnapshot = {
  commission_rate: number
  platform_fee_rate: number
  cancellation_charge: number
  /** Partner fee applies only when this order's customer has a valid partner referral. */
  partner_linked?: boolean
  partner_rate: number
  service_gst_rate: number
  tcs_rate: number
  tds_rate: number
  snapshotted_at: string
}

export type VendorOrderWorkflow = {
  stage?: VendorOrderStage
  assigned_at?: string
  acceptance_deadline_at?: string
  acceptance_timed_out_at?: string
  acceptance_alert_sent_at?: string
  acceptance_alert_unavailable_at?: string
  new_order_email_sent_at?: string
  accepted_at?: string
  /**
   * Vendor-facing order number for this seller's slice of a cart.
   * Multi-vendor carts get distinct ids (e.g. 1256-1, 1256-2); single-vendor
   * carts keep the parent Medusa display_id.
   */
  vendor_display_id?: string | null
  vendor_name?: string | null
  store_name?: string | null
  vendor_email?: string | null
  /**
   * Frozen marketplace rates for this vendor on this order.
   * Set at place/accept; never overwrite when admin changes global/vendor rates.
   */
  settlement_rates?: VendorSettlementRatesSnapshot | null
  shipping_method?: VendorShippingMethod
  /** Easy Ship aggregator: itl | shiprocket */
  shipping_provider?: "itl" | "shiprocket" | string | null
  shiprocket_order_id?: string | null
  shiprocket_shipment_id?: string | number | null
  shiprocket_awb?: string | null
  shiprocket_status?: string | null
  shiprocket_delivered_at?: string | null
  /** COD: courier confirmed cash collected */
  cod_cash_collected_at?: string | null
  /** NDR / failed delivery reason (not_available, refused, …) */
  ndr_reason?: string | null
  ndr_at?: string | null
  /** RTO lifecycle: rto_initiated | rto_in_transit | rto_delivered */
  rto_status?: string | null
  rto_at?: string | null
  easy_courier_id?: number | null
  easy_courier_partner?: string | null
  /** Shiprocket serviceability rate charged as forward logistic fee */
  easy_courier_rate?: number | null
  easy_pickup_location?: string | null
  easy_pickup_pincode?: string | null
  easy_package_weight?: number | null
  easy_package_length?: number | null
  easy_package_breadth?: number | null
  easy_package_height?: number | null
  easy_assign_warning?: string | null
  /**
   * Easy Ship booking lifecycle:
   * - intent: vendor chose Easy (no AWB yet)
   * - awaiting_admin: legacy status for a packet awaiting admin booking
   * - booked: admin created shipment / AWB
   * - cancelled: admin cancelled ITL/Shiprocket AWB — can rebook
   */
  easy_booking_status?:
    | "intent"
    | "awaiting_admin"
    | "booked"
    | "cancelled"
    | null
  /** Last Easy Ship cancel timestamp (admin) */
  easy_cancelled_at?: string | null
  /** Last tracked courier status snapshot from provider */
  easy_tracking_status?: string | null
  easy_tracking_checked_at?: string | null
  tracking_events_awb?: string | null
  tracking_events?: Array<{ date: string | null; status: string | null; location: string | null; activity: string | null }> | null
  /** When admin booked Easy Ship courier */
  admin_booked_at?: string | null
  /** Optional vendor-entered tracking / label links (Easy or Self) */
  tracking_number?: string | null
  tracking_url?: string | null
  label_url?: string | null
  /** Medusa fulfillment created when vendor marks RTD */
  medusa_fulfillment_id?: string | null
  medusa_shipped_at?: string | null
  self_courier_partner?: string | null
  self_tracking_source?: "shiprocket" | "carrier_api" | "manual" | null
  self_awb?: string | null
  self_dispatch_rate?: number | null
  self_packing_info?: string | null
  /** Vendor-entered POD / courier delivery confirmation for self-ship */
  self_delivery_confirmation?: string | null
  self_delivered_at?: string | null
  /** Reverse/return Shiprocket courier rate (Easy Ship returns) */
  return_courier_id?: number | null
  return_courier_name?: string | null
  return_courier_rate?: number | null
  invoice_generated_at?: string
  rtd_at?: string
  /** Self-ship: courier handover after To Dispatch */
  dispatched_at?: string
  updated_at?: string
}

type OrderLike = {
  id: string
  display_id?: string | number | null
  email?: string | null
  customer_id?: string | null
  status?: string | null
  metadata?: Record<string, unknown> | null
  summary?: Record<string, any> | null
  currency_code?: string | null
  created_at?: string | Date
  items?: any[]
  fulfillments?: any[]
  shipping_address?: any
  billing_address?: any
}

export function setVendorOrderCorsHeaders(res: MedusaResponse) {
  res.setHeader("Access-Control-Allow-Origin", process.env.VENDOR_CORS || "http://localhost:4000")
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-publishable-api-key")
  res.setHeader("Access-Control-Allow-Credentials", "true")
}

export function getVendorWorkflows(metadata?: Record<string, unknown> | null) {
  const raw = metadata?.vendor_order_workflows
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? { ...(raw as Record<string, VendorOrderWorkflow>) }
    : {}
}

export function getVendorWorkflow(
  metadata: Record<string, unknown> | null | undefined,
  vendorId: string
): VendorOrderWorkflow {
  return { ...(getVendorWorkflows(metadata)[vendorId] || {}) }
}

/**
 * Resolve which vendor a courier webhook belongs to (AWB / Shiprocket order id).
 * Falls back to a single vendor on the order when only one workflow exists.
 */
export function resolveVendorIdFromShipmentMetadata(
  metadata: Record<string, unknown> | null | undefined,
  refs: { awb?: string | null; shiprocketOrderId?: string | number | null }
): string | null {
  const awb = String(refs.awb || "").trim()
  const providerOrderId = String(refs.shiprocketOrderId || "").trim()
  const workflows = getVendorWorkflows(metadata)

  for (const [vendorId, wf] of Object.entries(workflows)) {
    const hitsAwb =
      awb &&
      (String(wf.shiprocket_awb || "") === awb ||
        String(wf.tracking_number || "") === awb ||
        String(wf.self_awb || "") === awb)
    const hitsOrder =
      providerOrderId && String(wf.shiprocket_order_id || "") === providerOrderId
    if (hitsAwb || hitsOrder) return vendorId
  }

  const rootAwb = String((metadata as any)?.shiprocket_awb || "").trim()
  const rootOrderId = String((metadata as any)?.shiprocket_order_id || "").trim()
  const rootMatches =
    (awb && rootAwb === awb) || (providerOrderId && rootOrderId === providerOrderId)
  if (rootMatches) {
    const keys = Object.keys(workflows)
    if (keys.length === 1) return keys[0]
  }

  const keys = Object.keys(workflows)
  if (keys.length === 1) return keys[0]
  return null
}

export function mergeVendorWorkflowMetadata(
  metadata: Record<string, unknown> | null | undefined,
  vendorId: string,
  patch: VendorOrderWorkflow
) {
  const base = { ...(metadata || {}) }
  const workflows = getVendorWorkflows(base)
  const cleanPatch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch || {})) {
    if (value !== undefined) cleanPatch[key] = value
  }
  const previous = workflows[vendorId] || {}
  // Never clobber an existing settlement snapshot unless explicitly replaced.
  if (
    previous.settlement_rates &&
    cleanPatch.settlement_rates == null
  ) {
    delete cleanPatch.settlement_rates
  }
  // Never overwrite an assigned vendor-facing order number.
  if (previous.vendor_display_id && cleanPatch.vendor_display_id == null) {
    delete cleanPatch.vendor_display_id
  }
  workflows[vendorId] = {
    ...previous,
    ...cleanPatch,
    settlement_rates:
      (cleanPatch.settlement_rates as VendorSettlementRatesSnapshot | undefined) ||
      previous.settlement_rates,
    updated_at: new Date().toISOString(),
  }
  return {
    ...base,
    vendor_order_workflows: workflows,
  }
}

/**
 * Give each vendor on a cart a stable vendor-facing order number.
 * Multi-vendor: `${parent}-1`, `${parent}-2`, … (sorted by vendor id).
 * Single-vendor: the parent Medusa display_id.
 */
export function ensureVendorDisplayIds(
  metadata: Record<string, unknown> | null | undefined,
  vendorIds: string[],
  parentDisplayId: string | number | null | undefined
): { metadata: Record<string, unknown>; changed: boolean } {
  const parent = String(parentDisplayId ?? "").trim()
  const ids = [...new Set(vendorIds.map((id) => String(id || "").trim()).filter(Boolean))].sort()
  let next = { ...(metadata || {}) }
  let changed = false
  const multi = ids.length > 1

  for (let i = 0; i < ids.length; i++) {
    const vendorId = ids[i]
    const workflow = getVendorWorkflow(next, vendorId)
    if (String(workflow.vendor_display_id || "").trim()) continue
    const vendor_display_id = !parent
      ? multi
        ? `V${i + 1}`
        : ""
      : multi
        ? `${parent}-${i + 1}`
        : parent
    if (!vendor_display_id) continue
    next = mergeVendorWorkflowMetadata(next, vendorId, { vendor_display_id })
    changed = true
  }

  return { metadata: next, changed }
}

/** Vendor portal / ledger number for this seller's slice. */
export function resolveVendorDisplayId(
  order: OrderLike,
  vendorId: string,
  workflow?: VendorOrderWorkflow | null
): string {
  const wf = workflow || getVendorWorkflow(order.metadata, vendorId)
  const fromWorkflow = String(wf.vendor_display_id || "").trim()
  if (fromWorkflow) return fromWorkflow
  const parent = String(order.display_id ?? "").trim()
  const vendorIds = Object.keys(getVendorWorkflows(order.metadata)).sort()
  if (parent && vendorIds.length > 1) {
    const index = vendorIds.indexOf(vendorId)
    if (index >= 0) return `${parent}-${index + 1}`
  }
  return parent || String(order.id || "")
}

function isMedusaOrderId(value: string) {
  return /^order[_-]/i.test(value.trim())
}

/** Human order number sent to ITL, Shiprocket, Xpressbees, Velocity, and other Easy Ship couriers. */
export function courierFacingOrderId(
  order: OrderLike,
  vendorId: string,
  workflow?: VendorOrderWorkflow | null,
  options?: { reverse?: boolean }
): string {
  const resolved = resolveVendorDisplayId(order, vendorId, workflow)
  const parent = String(order.display_id ?? "").trim()
  const base = (!isMedusaOrderId(resolved) && resolved) || parent
  const safeBase = String(base || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
  const id = safeBase && !isMedusaOrderId(safeBase) ? safeBase : parent.replace(/[^a-zA-Z0-9_-]/g, "")
  if (!id) {
    throw new Error("Display order number is missing; cannot book a courier shipment")
  }
  if (options?.reverse) return `${id}-RET`
  const wf = workflow || (vendorId ? getVendorWorkflow(order.metadata, vendorId) : null)
  const cancelled =
    wf?.easy_booking_status === "cancelled" || Boolean(String(wf?.easy_cancelled_at || "").trim())
  if (cancelled) return `${id}-R${String(Date.now()).slice(-6)}`
  return id
}

export function normalizeTrackingStatus(status: unknown) {
  const normalized = String(status || "").trim().toLowerCase()
  if (!normalized) return ""

  // RTO must be checked before generic "delivered"
  if (normalized.includes("rto") || normalized.includes("return_to_origin") || normalized.includes("return to origin")) {
    if (normalized.includes("deliver")) return "rto_delivered"
    if (normalized.includes("transit") || normalized.includes("in_transit")) return "rto_in_transit"
    return "rto_initiated"
  }

  if (
    (normalized.includes("cash") && normalized.includes("collect")) ||
    (normalized.includes("cod") && normalized.includes("collect")) ||
    normalized === "cash_collected" ||
    normalized === "cod_collected"
  ) {
    return "cash_collected"
  }

  if (
    normalized.includes("ndr") ||
    normalized.includes("undeliver") ||
    normalized.includes("not_available") ||
    normalized.includes("not available") ||
    normalized.includes("customer_not_available") ||
    normalized.includes("refused") ||
    normalized.includes("refuse") ||
    normalized.includes("rejected by customer")
  ) {
    return "ndr"
  }

  if (normalized.includes("delivered")) return "delivered"
  if (normalized.includes("out for delivery") || normalized.includes("out_for_delivery")) {
    return "out_for_delivery"
  }
  if (normalized.includes("out for pickup")) return "pickup_scheduled"
  if (normalized.includes("transit")) return "in_transit"
  if (normalized.includes("picked up") || normalized.includes("pickup completed") || normalized.includes("pickup done")) {
    return "picked_up"
  }
  if (normalized.includes("shipped") || normalized.includes("dispatched")) return "shipped"
  if (
    normalized.includes("pickup scheduled") ||
    normalized.includes("pickup assigned") ||
    normalized.includes("pickup generated") ||
    normalized.includes("pickup requested")
  ) {
    return "pickup_scheduled"
  }
  if (normalized.includes("pickup")) return "pickup_initiated"
  if (normalized.includes("manifest")) return "manifested"
  if (normalized.includes("label")) return "label_generated"
  if (normalized.includes("ready to ship") || normalized.includes("ready_to_ship")) return "ready_to_ship"
  if (normalized.includes("created") || normalized.includes("booked") || normalized.includes("awb")) {
    return normalized.includes("awb") ? "awb_assigned" : "created"
  }
  if (normalized.includes("cancel")) return "cancelled"
  return normalized.replace(/\s+/g, "_")
}

/** NDR / RTO — still in network, not customer-delivered. */
export function isExceptionTrackingStatus(status: string) {
  return ["ndr", "rto_initiated", "rto_in_transit", "rto_delivered"].includes(status)
}

export function isMovementTrackingStatus(status: string) {
  return ["in_transit", "out_for_delivery", "shipped", "picked_up", "ndr", "rto_initiated", "rto_in_transit"].includes(
    status
  )
}

export function isPreDispatchTrackingStatus(status: string) {
  return [
    "created",
    "booked",
    "manifested",
    "label_generated",
    "ready_to_ship",
    "pickup_scheduled",
  ].includes(status)
}

/**
 * Fulfillment status for an order.
 *
 * When a vendor workflow is supplied, ONLY that vendor's `medusa_fulfillment_id`
 * fulfillment is inspected, so a sibling vendor's delivered/shipped fulfillment
 * can never leak into this vendor's status. Missing id / not found => "pending".
 *
 * Without a workflow, the legacy order-wide aggregate is returned.
 */
export function deriveFulfillmentStatus(order: OrderLike, workflow?: VendorOrderWorkflow | null) {
  const fulfillments = order.fulfillments || []

  if (workflow) {
    const fulfillmentId = String(workflow.medusa_fulfillment_id || "").trim()
    if (!fulfillmentId) return "pending"
    const own = fulfillments.find((f) => f?.id === fulfillmentId)
    if (!own) return "pending"
    if (own.delivered_at) return "delivered"
    if (own.canceled_at) return "canceled"
    if (own.shipped_at) return "shipped"
    return "processing"
  }

  if (!fulfillments.length) return "pending"
  if (fulfillments.some((f) => f?.delivered_at)) return "delivered"
  if (fulfillments.some((f) => f?.shipped_at && !f?.canceled_at)) return "shipped"
  if (fulfillments.every((f) => f?.canceled_at)) return "canceled"
  return "processing"
}

export function isOrderCancelled(order: OrderLike): boolean {
  if (!order) return false
  const status = String(order.status || "").toLowerCase()
  if (status === "canceled" || status === "cancelled") return true
  const metadata = (order.metadata || {}) as Record<string, unknown>
  if (metadata.is_cancelled === true || metadata.cancelled === true) return true
  const cancellation = readCancellationInfo(order as any)
  if (cancellation?.is_cancelled) return true
  return false
}

export function deriveVendorStage(order: OrderLike, workflow: VendorOrderWorkflow): VendorOrderStage {
  if (isOrderCancelled(order)) return "cancelled"

  const metadata = order.metadata || {}
  if (workflow.stage === "delivered") return "delivered"

  // Scoped to THIS vendor's fulfillment only — sibling deliveries must not leak.
  const fulfillmentStatus = deriveFulfillmentStatus(order, workflow)
  // Medusa fulfillment "Mark as delivered" must win over stale Shiprocket "shipped"
  if (fulfillmentStatus === "delivered") return "delivered"

  // Root shiprocket_status is shared across the order; with multiple vendor
  // workflows it may belong to a sibling, so never fall back to it.
  const hasMultipleVendorWorkflows = Object.keys(getVendorWorkflows(metadata)).length > 1
  const rootShiprocketStatus = hasMultipleVendorWorkflows ? null : metadata.shiprocket_status

  const status = normalizeTrackingStatus(
    workflow.shiprocket_status ||
      rootShiprocketStatus ||
      workflow.stage ||
      fulfillmentStatus
  )

  if (status === "delivered") return "delivered"
  // Prefer explicit RTD hold over Medusa fulfillment "shipped" when tracking is still pre-dispatch
  if (
    workflow.rtd_at &&
    workflow.stage === "to_dispatch" &&
    !isMovementTrackingStatus(status) &&
    status !== "shipped"
  ) {
    return "to_dispatch"
  }
  if (isMovementTrackingStatus(status)) return "in_transit"
  if (isPreDispatchTrackingStatus(status) && workflow.rtd_at) return "to_dispatch"
  if (workflow.stage) return workflow.stage
  return "to_accept"
}

export function getVendorOrderStatusLabel(
  stage: VendorOrderStage,
  trackingStatus?: string | null
) {
  if (stage === "cancelled") return "Cancelled"
  if (stage === "to_accept") return "Pending"
  if (stage === "to_pack") return "Not packed"
  if (stage === "to_dispatch") return "Not shipped"
  if (stage === "delivered") return "Delivered"
  if (stage === "in_transit") {
    const t = normalizeTrackingStatus(trackingStatus || "")
    if (t === "picked_up") return "Picked up · In transit"
    if (t === "out_for_delivery") return "Out for delivery"
    if (t === "ndr") return "Delivery attempt failed"
    if (t === "rto_initiated" || t === "rto_in_transit") return "RTO in progress"
    if (t === "rto_delivered") return "Returned to origin"
    return "On the way"
  }
  return "Delivered"
}

/** Admin-facing acceptance / fulfillment label for a vendor on an order. */
export function getAdminVendorAcceptanceLabel(
  workflow: VendorOrderWorkflow,
  stage?: VendorOrderStage
) {
  if (stage === "cancelled") return "Order cancelled"
  if (isAcceptanceOverdue(workflow)) return "Acceptance overdue — admin action needed"
  const effective = stage || workflow.stage
  if (workflow.accepted_at || (effective && effective !== "to_accept")) {
    if (effective === "delivered") return "Delivered"
    if (effective === "in_transit") return "Accepted — in transit"
    if (effective === "to_dispatch") return "Accepted — ready to dispatch"
    if (effective === "to_pack") return "Accepted by vendor"
    return "Accepted by vendor"
  }
  return "Awaiting vendor acceptance"
}

export function isVendorAccepted(workflow: VendorOrderWorkflow) {
  return Boolean(workflow.accepted_at || (workflow.stage && workflow.stage !== "to_accept"))
}

export function getPaymentType(order: OrderLike) {
  const metadata = order.metadata || {}
  const method = String(metadata.payment_method || metadata.payment_type || "").toLowerCase()
  return method === "cod" ? "PostPaid" : "Prepaid"
}

/** Coerce Medusa item quantity to a positive int for Shiprocket `units`. */
export function getItemUnits(item: any): number {
  const candidates = [
    item?.quantity,
    item?.detail?.quantity,
    item?.raw_quantity,
    item?.detail?.raw_quantity,
    item?.quantity?.value,
    item?.detail?.quantity?.value,
    item?.raw_quantity?.value,
    item?.detail?.raw_quantity?.value,
    item?.quantity?.numeric,
    item?.detail?.quantity?.numeric,
  ]

  for (const raw of candidates) {
    if (raw == null || typeof raw === "object") continue
    const n = typeof raw === "string" ? parseFloat(raw) : Number(raw)
    if (Number.isFinite(n) && n > 0) return Math.max(1, Math.round(n))
  }

  // BigNumber-like objects: { value: "1", precision: 20 }
  for (const obj of [
    item?.quantity,
    item?.detail?.quantity,
    item?.raw_quantity,
    item?.detail?.raw_quantity,
  ]) {
    if (obj && typeof obj === "object" && obj.value != null) {
      const n = typeof obj.value === "string" ? parseFloat(obj.value) : Number(obj.value)
      if (Number.isFinite(n) && n > 0) return Math.max(1, Math.round(n))
    }
  }

  return 1
}

export function getItemUnitPrice(item: any): number {
  const candidates = [
    item?.unit_price,
    item?.detail?.unit_price,
    item?.unit_price?.value,
    item?.raw_unit_price?.value,
    item?.detail?.unit_price?.value,
  ]

  for (const raw of candidates) {
    if (raw == null || typeof raw === "object") continue
    const n = typeof raw === "string" ? parseFloat(raw) : Number(raw)
    if (Number.isFinite(n) && n >= 0) return n
  }

  for (const obj of [item?.unit_price, item?.raw_unit_price, item?.detail?.unit_price]) {
    if (obj && typeof obj === "object" && obj.value != null) {
      const n = typeof obj.value === "string" ? parseFloat(obj.value) : Number(obj.value)
      if (Number.isFinite(n) && n >= 0) return n
    }
  }

  return 0
}

export function pickVendorItems(order: OrderLike, vendorProductIds: string[]) {
  const ids = new Set(vendorProductIds)
  return (order.items || []).filter((item) => {
    const productId = item.product_id || item.variant?.product_id
    return productId && ids.has(productId)
  })
}

/** Sum line totals for items belonging to this vendor (unit price × quantity). */
export function sumVendorLineTotal(order: OrderLike, vendorProductIds: string[]): number {
  return pickVendorItems(order, vendorProductIds).reduce((sum, item) => {
    return sum + getItemUnitPrice(item) * getItemUnits(item)
  }, 0)
}

export type VendorOrderSettlementRates = {
  commission_rate: number
  tcs_rate: number
  tds_rate: number
  platform_fee_rate?: number
  partner_rate?: number
  service_gst_rate?: number
}

export type VendorOrderSettlement = {
  taxable_amount: number
  gst_amount: number
  gst_rate: number
  commission_amount: number
  tcs_amount: number
  tds_amount: number
  net_amount: number
  tcs_rate: number
  tds_rate: number
  commission_rate: number
  platform_fee: number
  platform_gst: number
  partner_commission: number
  partner_gst: number
  commission_gst: number
  logistic_fee: number
  logistic_gst: number
  customer_shipping_fee: number
  customer_shipping_gst: number
  customer_shipping_total: number
  return_fee: number
  return_logistic_gst: number
  listing_total: number
}

function resolveItemGstRate(item: any): number {
  const candidates = [
    item?.metadata?.gst_rate,
    item?.metadata?.tax_code,
    item?.variant?.product?.metadata?.gst_rate,
    item?.variant?.product?.metadata?.tax_code,
    item?.product?.metadata?.gst_rate,
    item?.product?.metadata?.tax_code,
  ]
  for (const raw of candidates) {
    const parsed = parseLineGstRate(raw)
    if (parsed > 0) return parsed
  }
  // No vendor GST set — do not invent 18%
  return 0
}

/** Prefer a real GST rate from DB when graph metadata is missing or zero. */
function pickPreferredGstMeta(
  existing: Record<string, any>,
  fromDb: { gst_rate?: string | null; tax_code?: string | null }
) {
  const existingRate = parseLineGstRate(existing.gst_rate ?? existing.tax_code)
  if (existingRate > 0) {
    return {
      ...existing,
      gst_rate: existing.gst_rate ?? existingRate,
      tax_code: existing.tax_code ?? `GST_${existingRate}`,
    }
  }

  const dbRate = parseLineGstRate(fromDb.gst_rate ?? fromDb.tax_code)
  return {
    ...existing,
    gst_rate: fromDb.gst_rate ?? (dbRate > 0 ? dbRate : existing.gst_rate ?? null),
    tax_code: fromDb.tax_code ?? (dbRate > 0 ? `GST_${dbRate}` : existing.tax_code ?? null),
  }
}

/** Marketplace tax preview for a vendor's lines on an order (GST / TCS / TDS). */
export function buildVendorOrderSettlement(
  vendorItems: any[],
  rates: VendorOrderSettlementRates,
  fees?: { logistic_fee?: number; return_fee?: number; customer_shipping_total?: number }
): VendorOrderSettlement {
  const lines = vendorItems.map((item) => {
    const qty = getItemUnits(item)
    const unit = Number(item?.unit_price || 0)
    return {
      inclusive_amount: Math.round(unit * qty * 100) / 100,
      gst_rate: resolveItemGstRate(item),
    }
  })

  const settlement = calculateMarketplaceSettlementFromLines(lines, rates)
  const ledgerRates = {
    platform_rate: Number(rates.platform_fee_rate ?? DEFAULT_PLATFORM_FEE_RATE),
    commission_rate: settlement.commission_rate,
    partner_rate: Number(rates.partner_rate ?? DEFAULT_PARTNER_COMMISSION_RATE),
    output_gst_rate: settlement.gst_rate,
    service_gst_rate: Number(rates.service_gst_rate ?? DEFAULT_SERVICE_GST_RATE),
    tcs_rate: settlement.tcs_rate,
    tds_rate: settlement.tds_rate,
  }
  const saleLedger = calculateVendorLedgerSettlement({
    category: "sale",
    item_price: settlement.taxable_amount,
    logistic_fee: Math.max(0, Number(fees?.logistic_fee) || 0),
    customer_shipping_total: Math.max(0, Number(fees?.customer_shipping_total) || 0),
    rates: ledgerRates,
  })
  const ledger = overlaySaleDeductions(
    saleLedger,
    { reverse_logistic_fee: Math.max(0, Number(fees?.return_fee) || 0) },
    ledgerRates
  )
  return {
    taxable_amount: settlement.taxable_amount,
    gst_amount: settlement.gst_amount,
    gst_rate: settlement.gst_rate,
    commission_amount: settlement.commission_amount,
    tcs_amount: settlement.tcs_amount,
    tds_amount: settlement.tds_amount,
    net_amount: ledger.balance_delta,
    tcs_rate: settlement.tcs_rate,
    tds_rate: settlement.tds_rate,
    commission_rate: settlement.commission_rate,
    platform_fee: Math.abs(ledger.platform_fee),
    platform_gst: Math.abs(ledger.platform_gst),
    partner_commission: Math.abs(ledger.partner_commission),
    partner_gst: Math.abs(ledger.partner_gst),
    commission_gst: Math.abs(ledger.commission_gst),
    logistic_fee: Math.abs(ledger.logistic_fee),
    logistic_gst: Math.abs(ledger.logistic_gst),
    customer_shipping_fee: Math.abs(ledger.customer_shipping_fee),
    customer_shipping_gst: Math.abs(ledger.customer_shipping_gst),
    customer_shipping_total: Math.abs(ledger.customer_shipping_total),
    return_fee: Math.abs(ledger.reverse_logistic_fee),
    return_logistic_gst: Math.abs(ledger.reverse_logistic_gst),
    listing_total: ledger.listing_total,
  }
}

/**
 * Attach product gst_rate / tax_code onto order items when graph relations omit them.
 * Fixes GST=0 on vendor order views for GST-inclusive catalog products.
 */
export async function enrichOrdersWithProductGstMetadata(
  pool: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> },
  orders: any[]
) {
  const productIds = new Set<string>()
  for (const order of orders || []) {
    for (const item of order?.items || []) {
      const productId = item?.product_id || item?.variant?.product_id
      if (productId) productIds.add(String(productId))
    }
  }
  if (!productIds.size) return

  const { rows } = await pool.query(
    `
      SELECT
        id,
        metadata->>'gst_rate' AS gst_rate,
        metadata->>'tax_code' AS tax_code
      FROM product
      WHERE id = ANY($1::text[])
    `,
    [Array.from(productIds)]
  )

  const byId = new Map(
    (rows || []).map((row: any) => [
      String(row.id),
      {
        gst_rate: row.gst_rate,
        tax_code: row.tax_code,
      },
    ])
  )

  for (const order of orders || []) {
    for (const item of order?.items || []) {
      const productId = String(item?.product_id || item?.variant?.product_id || "")
      const productMeta = byId.get(productId)
      if (!productMeta) continue

      const existingVariantProduct = item.variant?.product || {}
      const existingMetadata = {
        ...(existingVariantProduct.metadata || {}),
        ...(item.product?.metadata || {}),
        ...(item.metadata || {}),
      }

      const nextMetadata = pickPreferredGstMeta(existingMetadata, productMeta)

      item.metadata = {
        ...(item.metadata || {}),
        gst_rate: nextMetadata.gst_rate,
        tax_code: nextMetadata.tax_code,
      }
      item.product = {
        ...(item.product || {}),
        metadata: {
          ...(item.product?.metadata || {}),
          ...nextMetadata,
        },
      }
      if (item.variant) {
        item.variant.product = {
          ...(item.variant.product || {}),
          metadata: {
            ...(item.variant.product?.metadata || {}),
            ...nextMetadata,
          },
        }
      }
    }
  }
}

/**
 * Mirror of vendor-earnings.ts resolveCustomerShippingTotal: shipping is charged
 * once per cart, so with multiple vendor workflows only the lexicographically
 * first (sorted) workflow vendor receives it; every other vendor gets 0.
 */
function resolveVendorCustomerShipping(
  metadata: Record<string, unknown> | null | undefined,
  vendorId: string,
  cartItemsTotal: number
): number {
  const chargedShipping = orderCustomerShipping(metadata, cartItemsTotal)
  if (chargedShipping <= 0) return 0
  const workflowVendors = Object.keys(getVendorWorkflows(metadata)).sort()
  if (workflowVendors.length > 1 && workflowVendors[0] !== vendorId) return 0
  return chargedShipping
}

/** Copy of order metadata whose vendor_order_workflows holds ONLY this vendor's entry. */
function scrubMetadataForVendor(
  metadata: Record<string, unknown> | null | undefined,
  vendorId: string,
  workflow: VendorOrderWorkflow
): Record<string, unknown> | null | undefined {
  if (!metadata) return metadata
  const hasOwnEntry = Object.prototype.hasOwnProperty.call(getVendorWorkflows(metadata), vendorId)
  return {
    ...metadata,
    vendor_order_workflows: hasOwnEntry ? { [vendorId]: workflow } : {},
  }
}

export function formatVendorOrder(
  order: OrderLike,
  vendorId: string,
  vendorProductIds: string[],
  rates?: VendorOrderSettlementRates | null
) {
  const vendorItems = pickVendorItems(order, vendorProductIds)
  const workflow = withRecoveredAcceptanceDeadline(
    getVendorWorkflow(order.metadata, vendorId),
    order.metadata,
    vendorId,
    order.created_at instanceof Date ? order.created_at.toISOString() : order.created_at
  )
  const stage = deriveVendorStage(order, workflow)
  const total = vendorItems.reduce(
    (sum, item) => sum + Number(item.unit_price || 0) * getItemUnits(item),
    0
  )
  const cartItemsTotal = (order.items || []).reduce(
    (sum, item) => sum + Number(item.unit_price || 0) * getItemUnits(item),
    0
  )

  // Prefer frozen order rates for preview so UI matches ledger after admin changes.
  const snap = workflow.settlement_rates
  const effectiveRates: VendorOrderSettlementRates | null | undefined = snap
    ? {
        commission_rate: Number(snap.commission_rate),
        tcs_rate: Number(snap.tcs_rate),
        tds_rate: Number(snap.tds_rate),
        platform_fee_rate: Number(snap.platform_fee_rate),
        partner_rate: Number(snap.partner_rate),
        service_gst_rate: Number(snap.service_gst_rate),
      }
    : rates

  const settlement = effectiveRates
    ? buildVendorOrderSettlement(vendorItems, effectiveRates, {
        logistic_fee:
          workflow.shipping_method === "easy"
            ? Math.max(0, Number(workflow.easy_courier_rate) || 0)
            : 0,
        return_fee: Math.max(0, Number(workflow.return_courier_rate) || 0),
        customer_shipping_total: resolveVendorCustomerShipping(
          order.metadata,
          vendorId,
          cartItemsTotal
        ),
      })
    : null
  const cancellation = readCancellationInfo(order as any)
  const isCancelled = cancellation.is_cancelled || isOrderCancelled(order)
  const reassignmentHistory = Array.isArray(order.metadata?.vendor_reassignment_history)
    ? order.metadata.vendor_reassignment_history as Array<Record<string, any>> : []
  const latestUpdate = [...reassignmentHistory].reverse().find(entry => entry.to_vendor_id === vendorId)
  const statusLabel = isCancelled
    ? cancellation.source === "admin"
      ? "Cancelled by admin"
      : "Cancelled"
    : isAcceptanceOverdue(workflow)
      ? "Acceptance overdue"
      : getVendorOrderStatusLabel(
          stage,
          workflow.easy_tracking_status || workflow.shiprocket_status
        )

  const vendorDisplayId = resolveVendorDisplayId(order, vendorId, workflow)
  const parentDisplayId = String(order.display_id ?? "").trim() || null

  const formatted: Record<string, any> = {
    ...order,
    // Vendor portal shows this seller's slice id, not the shared cart id.
    display_id: vendorDisplayId,
    parent_display_id: parentDisplayId,
    vendor_display_id: vendorDisplayId,
    items: vendorItems,
    product_names: vendorItems.map((item) => item.title).filter(Boolean),
    total: total || (order.summary as any)?.current_order_total || 0,
    fulfillment_status: deriveFulfillmentStatus(order, workflow),
    metadata: scrubMetadataForVendor(order.metadata, vendorId, workflow),
    vendor_stage: stage,
    acceptance_deadline_at: workflow.acceptance_deadline_at || null,
    acceptance_timed_out_at: workflow.acceptance_timed_out_at || null,
    order_update_notice: latestUpdate ? {
      at: latestUpdate.at, from_vendor_id: latestUpdate.from_vendor_id,
      previous_variant_title: latestUpdate.previous_variant_title || null,
      new_variant_title: latestUpdate.new_variant_title || null,
      previous_unit_price: latestUpdate.previous_unit_price ?? null,
      unit_price: latestUpdate.unit_price ?? null,
    } : null,
    vendor_status_label: statusLabel,
    cancelled: isCancelled,
    cancelled_by: cancellation.source,
    // Vendor portal must never see the customer-facing cancel message.
    cancellation_note: cancellation.vendor_message || null,
    cancellation_at: cancellation.cancelled_at,
    cancellation_label: cancellation.cancelled_by_label,
    payment_type: getPaymentType(order),
    vendor_workflow: workflow,
    settlement,
    taxable_amount: settlement?.taxable_amount ?? null,
    gst_amount: settlement?.gst_amount ?? null,
    tcs_amount: settlement?.tcs_amount ?? null,
    tds_amount: settlement?.tds_amount ?? null,
    commission_amount: settlement?.commission_amount ?? null,
    customer_details_hidden: stage === "delivered",
  }

  // Privacy: hide PII after delivery (Flipkart-style seller portal)
  if (stage === "delivered") {
    formatted.email = null
    formatted.customer_id = order.customer_id || null
    formatted.shipping_address = redactAddress(order.shipping_address)
    formatted.billing_address = redactAddress(order.billing_address)
    formatted.customer = null
  }

  return formatted
}

function redactAddress(address: any) {
  if (!address || typeof address !== "object") return null
  return {
    ...address,
    first_name: null,
    last_name: null,
    phone: null,
    company: null,
    address_1: null,
    address_2: null,
    city: null,
    province: null,
    postal_code: null,
    country_code: address.country_code || null,
    metadata: { redacted: true, reason: "delivered" },
  }
}

export async function getVendorProductIds(req: MedusaRequest, vendorId: string) {
  const query = req.scope.resolve("query")
  const { data: vendorProducts } = await query.graph({
    entity: "product",
    fields: ["id"],
    filters: {
      metadata: {
        vendor_id: vendorId,
      },
    },
  })

  return (vendorProducts || []).map((product: any) => product.id).filter(Boolean)
}

export async function getVendorOrderOrRespond(
  req: MedusaRequest,
  res: MedusaResponse,
  vendorId: string,
  orderId: string,
  allowCancelledAssignment = false
) {
  const vendorProductIds = await getVendorProductIds(req, vendorId)
  if (!vendorProductIds.length) {
    res.status(404).json({ message: "Order not found for this vendor" })
    return null
  }

  const query = req.scope.resolve("query")
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "email",
      "status",
      "is_draft_order",
      "metadata",
      "summary",
      "currency_code",
      "created_at",
      "updated_at",
      "customer_id",
      "shipping_address.*",
      "billing_address.*",
      "items.id",
      "items.title",
      "items.variant_title",
      "items.quantity",
      "items.raw_quantity",
      "items.detail.quantity",
      "items.detail.raw_quantity",
      "items.unit_price",
      "items.raw_unit_price",
      "items.product_id",
      "items.metadata",
      "items.variant.product_id",
      "items.variant.product.metadata",
      "items.variant_sku",
      "items.variant.sku",
      "fulfillments.id",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
    ],
    filters: { id: orderId },
  })

  const order = data?.[0]
  const history = (order?.metadata as any)?.vendor_reassignment_history
  const wasCancelledByAdmin = allowCancelledAssignment && Array.isArray(history) &&
    history.some((entry: any) => entry?.from_vendor_id === vendorId && entry.action === "admin_cancel_and_relocate")
  if (!order || (pickVendorItems(order, vendorProductIds).length === 0 && !wasCancelledByAdmin)) {
    res.status(404).json({ message: "Order not found for this vendor" })
    return null
  }

  return { order, vendorProductIds }
}

export async function updateVendorOrderWorkflow(
  req: MedusaRequest,
  order: OrderLike,
  vendorId: string,
  patch: VendorOrderWorkflow
) {
  const orderModuleService = req.scope.resolve(Modules.ORDER)
  // Always merge from the latest DB metadata so a stale accept payload cannot
  // wipe sibling vendors' frozen settlement_rates snapshots.
  let latestMetadata = order.metadata
  try {
    const fresh = await orderModuleService.retrieveOrder(order.id)
    latestMetadata = (fresh as OrderLike)?.metadata ?? order.metadata
  } catch {
    latestMetadata = order.metadata
  }
  const metadata = withCustomerShipmentMirror(
    mergeVendorWorkflowMetadata(latestMetadata, vendorId, patch)
  )
  await orderModuleService.updateOrders(order.id, { metadata })
  return metadata
}

const CUSTOMER_STATUS_RANK: Record<string, number> = {
  cancelled: 0,
  not_shipped: 1,
  created: 2,
  awb_assigned: 3,
  label_generated: 4,
  manifested: 5,
  ready_to_ship: 6,
  pickup_scheduled: 7,
  pickup_initiated: 8,
  picked_up: 9,
  shipped: 10,
  in_transit: 11,
  ndr: 12,
  out_for_delivery: 13,
  rto_initiated: 14,
  rto_in_transit: 15,
  rto_delivered: 16,
  delivered: 20,
  cash_collected: 21,
}

function customerStatusRank(status: string) {
  return CUSTOMER_STATUS_RANK[status] ?? 2
}

/** Customer, vendor, and admin all read one courier status from the vendor slices. */
export function customerFacingShipment(metadata?: Record<string, unknown> | null) {
  const workflows = Object.values(getVendorWorkflows(metadata)).filter(
    (workflow) => workflow?.shipping_method === "easy" || workflow?.shipping_method === "self"
  )
  const slices = workflows
    .map((workflow) => ({
      status: normalizeTrackingStatus(workflow.shiprocket_status || ""),
      awb: String(workflow.shiprocket_awb || workflow.tracking_number || workflow.self_awb || "").trim(),
      deliveredAt:
        typeof workflow.shiprocket_delivered_at === "string" ? workflow.shiprocket_delivered_at : "",
    }))
    .filter((slice) => slice.status || slice.awb)

  if (!slices.length) return null

  const active = slices.filter((slice) => slice.status !== "cancelled")
  const pool = active.length ? active : slices
  const allDelivered = pool.every(
    (slice) => slice.status === "delivered" || slice.status === "cash_collected"
  )
  const chosen = pool.reduce((best, slice) =>
    customerStatusRank(slice.status || "created") < customerStatusRank(best.status || "created")
      ? slice
      : best
  )
  const awbs = [...new Set(pool.map((slice) => slice.awb).filter(Boolean))]
  const deliveredAt = pool
    .map((slice) => slice.deliveredAt)
    .filter(Boolean)
    .sort()
    .at(-1)

  return {
    status: allDelivered ? "delivered" : chosen.status || "created",
    awb: awbs.length === 1 ? awbs[0] : "",
    delivered_at: allDelivered ? deliveredAt || null : null,
  }
}

export function withCustomerShipmentMirror(
  metadata: Record<string, unknown> | null | undefined
) {
  const base = { ...(metadata || {}) }
  const snapshot = customerFacingShipment(base)
  if (!snapshot?.status) return base
  return {
    ...base,
    shiprocket_status: snapshot.status,
    ...(snapshot.awb ? { shiprocket_awb: snapshot.awb } : {}),
    ...(snapshot.delivered_at ? { shiprocket_delivered_at: snapshot.delivered_at } : {}),
  }
}

export function buildShiprocketForwardPayload(
  order: OrderLike,
  vendorItems: any[],
  vendorId: string,
  options?: {
    courier_id?: number | string | null
    courier_name?: string | null
    pickup_location?: string | null
    weight?: number | null
    length?: number | null
    breadth?: number | null
    height?: number | null
    workflow?: VendorOrderWorkflow | null
  }
) {
  const pickupLocation =
    String(options?.pickup_location || "").trim() ||
    process.env.SHIPROCKET_PICKUP_LOCATION ||
    ""
  if (!pickupLocation) {
    throw new Error(
      "Shiprocket pickup location is missing. Complete vendor store address or set SHIPROCKET_PICKUP_LOCATION."
    )
  }

  const defaultLength = Number(process.env.SHIPROCKET_DEFAULT_LENGTH || 10)
  const defaultBreadth = Number(process.env.SHIPROCKET_DEFAULT_BREADTH || 10)
  const defaultHeight = Number(process.env.SHIPROCKET_DEFAULT_HEIGHT || 10)
  const defaultWeight = Number(process.env.SHIPROCKET_DEFAULT_WEIGHT || 0.5)

  const length =
    options?.length != null && Number(options.length) > 0 ? Number(options.length) : defaultLength
  const breadth =
    options?.breadth != null && Number(options.breadth) > 0 ? Number(options.breadth) : defaultBreadth
  const height =
    options?.height != null && Number(options.height) > 0 ? Number(options.height) : defaultHeight
  const weight =
    options?.weight != null && Number(options.weight) > 0 ? Number(options.weight) : defaultWeight
  const address = order.shipping_address || order.billing_address || {}
  const firstName = address.first_name || "Customer"
  const lastName = address.last_name || "Customer"
  const phoneDigits = String(address.phone || "").replace(/\D/g, "")
  const billingPhone = phoneDigits.length > 10 ? phoneDigits.slice(-10) : phoneDigits
  const subTotal = vendorItems.reduce(
    (sum, item) => sum + getItemUnitPrice(item) * getItemUnits(item),
    0
  )

  const payload: Record<string, unknown> = {
    order_id: courierFacingOrderId(order, vendorId, options?.workflow),
    order_date: new Date(order.created_at || Date.now()).toISOString().slice(0, 10),
    pickup_location: pickupLocation,
    billing_customer_name: `${firstName} ${lastName}`.trim(),
    billing_last_name: lastName,
    billing_address: address.address_1 || "",
    billing_address_2: address.address_2 || "",
    billing_city: address.city || "",
    billing_pincode: address.postal_code || "",
    billing_state: address.province || "",
    billing_country: String(address.country_code || "IN").toUpperCase(),
    billing_email: order.email || "",
    billing_phone: billingPhone,
    shipping_is_billing: true,
    length,
    breadth,
    height,
    weight,
    order_items: vendorItems.map((item) => {
      const units = Number(getItemUnits(item))
      const sellingPrice = Number(getItemUnitPrice(item))
      return {
        name: String(item.title || "Item"),
        sku: String(item.variant_sku || item.variant?.sku || item.id || "SKU"),
        units: Number.isFinite(units) && units > 0 ? units : 1,
        selling_price: Number.isFinite(sellingPrice) && sellingPrice >= 0 ? sellingPrice : 0,
      }
    }),
    payment_method: getPaymentType(order) === "PostPaid" ? "COD" : "Prepaid",
    sub_total: subTotal,
  }

  if (!Array.isArray(payload.order_items) || (payload.order_items as any[]).length === 0) {
    throw new Error("Cannot create Shiprocket order: no vendor line items with units")
  }

  console.log(
    "[Shiprocket] Forward payload items:",
    JSON.stringify(payload.order_items)
  )

  const courierId = options?.courier_id != null ? Number(options.courier_id) : NaN
  if (Number.isFinite(courierId) && courierId > 0) {
    payload.courier_id = courierId
  }
  if (options?.courier_name) {
    payload.courier_name = String(options.courier_name).trim()
  }

  return payload
}

export function extractTrackingStatus(payload: any): string {
  const candidates = [
    payload?.current_status,
    payload?.status,
    payload?.tracking_data?.shipment_track?.[0]?.current_status,
    payload?.tracking_data?.shipment_track_activities?.[0]?.status,
    payload?.tracking_data?.shipment_track_activities?.[0]?.activity,
    payload?.data?.current_status,
    payload?.data?.status,
  ]

  return normalizeTrackingStatus(candidates.find(Boolean))
}

function humanizeTrackingStatus(status: string) {
  if (status === "delivered") return "Delivered"
  if (status === "cash_collected") return "COD cash collected"
  if (status === "ndr") return "Delivery attempt failed (NDR)"
  if (status === "rto_initiated") return "RTO initiated"
  if (status === "rto_in_transit") return "RTO in transit"
  if (status === "rto_delivered") return "Returned to origin"
  if (status === "out_for_delivery") return "Out for delivery"
  if (status === "in_transit") return "In transit"
  if (status === "picked_up") return "Picked up"
  if (status === "shipped") return "Shipped"
  if (status === "pickup_scheduled") return "Pickup scheduled"
  if (status === "pickup_initiated") return "Pickup initiated"
  if (status === "manifested") return "Manifested"
  if (status === "label_generated") return "Label generated"
  if (status === "ready_to_ship") return "Ready to ship"
  if (status === "awb_assigned") return "AWB assigned"
  if (status === "created") return "Created"
  if (status === "cancelled") return "Cancelled"
  if (status === "not_shipped") return "Not shipped"
  return status
    ? status.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase())
    : "Not shipped"
}

export function extractTrackingEvents(payload: any) {
  const activities =
    payload?.tracking_data?.shipment_track_activities ||
    payload?.shipment_track_activities ||
    payload?.data?.shipment_track_activities ||
    payload?.data?.tracking_data?.shipment_track_activities ||
    []

  if (!Array.isArray(activities)) return []

  const clean = (value: unknown, max: number) =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null

  return activities.map((activity: any) => ({
    date: clean(activity?.date || activity?.datetime || activity?.created_at || activity?.status_date_time, 80),
    status: clean(activity?.status || activity?.activity || activity?.current_status, 180),
    location: (() => {
      const location = clean(activity?.location || activity?.city || activity?.status_location || activity?.scan_location, 180)
      return location && !/^(na|n\/a|null|unknown)$/i.test(location) ? location : null
    })(),
    activity: clean(activity?.activity || activity?.status_remark || activity?.remark || activity?.status, 500),
  })).filter((event) => event.status || event.location || event.activity)
    .map((event, index) => ({ event, index, time: event.date ? Date.parse(event.date.replace(" ", "T")) : NaN }))
    .sort((a, b) => Number.isNaN(a.time) ? (Number.isNaN(b.time) ? a.index - b.index : 1)
      : Number.isNaN(b.time) ? -1 : b.time - a.time || a.index - b.index)
    .slice(0, 100).map(({ event }) => event)
}

export function summarizeTrackingPayload(input: {
  provider: string
  courierPartnerName?: string | null
  awb?: string | null
  payload?: any
  status?: string
  error?: string | null
  source?: string | null
}) {
  const status = normalizeTrackingStatus(input.status || extractTrackingStatus(input.payload) || "not_shipped")
  const shipment = input.payload?.tracking_data?.shipment_track?.[0] || {}

  return {
    provider: input.provider,
    courier_partner_name:
      input.courierPartnerName ||
      shipment?.courier_name ||
      input.payload?.tracking_data?.courier_name ||
      null,
    awb: input.awb || shipment?.awb_code || null,
    status,
    status_label: humanizeTrackingStatus(status),
    ndr_reason:
      input.payload?.ndr_reason ||
      input.payload?.tracking_data?.ndr_reason ||
      input.payload?.reason ||
      null,
    source:
      input.source ||
      (input.payload
        ? input.provider === "easy"
          ? "easy_ship"
          : "shiprocket"
        : "manual"),
    error: input.error || null,
    checkpoints: extractTrackingEvents(input.payload),
  }
}
