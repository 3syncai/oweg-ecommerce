import type { MedusaRequest } from "@medusajs/framework/http"
import ReturnModuleService from "../modules/returns/service"
import { RETURN_MODULE } from "../modules/returns"
import { getEasyShipProvider, parseEasyShipProviderName } from "../services/easy-ship"
import { syncOrderReturnMetadata } from "../services/sync-order-return-metadata"
import {
  extractTrackingStatus,
  getVendorProductIds,
  getVendorWorkflows,
  normalizeTrackingStatus,
  type VendorOrderWorkflow,
} from "./vendor-order-workflow"
import { syncVendorShipmentTracking } from "./vendor-shipment-tracking-sync"
import { getReturnMetadata } from "./vendor-return-shiprocket"

type MedusaContainer = MedusaRequest["scope"]

const OPEN_RETURN_STATUSES = new Set(["pickup_initiated", "picked_up"])
const PICKED_STATUSES = new Set([
  "picked_up",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "ndr",
])
const RECEIVED_STATUSES = new Set(["delivered", "rto_delivered", "cash_collected"])

function checkedRecently(value: unknown, maxAgeMs: number) {
  const at = typeof value === "string" ? Date.parse(value) : NaN
  return Number.isFinite(at) && Date.now() - at < maxAgeMs
}

export async function syncReturnShipmentTracking(input: {
  container: MedusaContainer
  returnRequestId: string
  maxAgeMs?: number
}) {
  const returnService: ReturnModuleService = input.container.resolve(RETURN_MODULE)
  const requests = await returnService.listReturnRequests({ id: input.returnRequestId })
  const request = requests[0]
  if (!request) return { updated: false, status: "" }

  const status = String(request.status || "")
  if (!OPEN_RETURN_STATUSES.has(status)) {
    return { updated: false, status: request.shiprocket_status || status }
  }

  const awb = String(request.shiprocket_awb || "").trim()
  if (!awb) return { updated: false, status: request.shiprocket_status || status }

  const meta = getReturnMetadata(request)
  if (meta.reverse_shipping_method !== "easy") {
    return { updated: false, status: request.shiprocket_status || status }
  }
  if (checkedRecently(meta.reverse_tracking_checked_at, input.maxAgeMs ?? 90_000)) {
    return { updated: false, status: request.shiprocket_status || status }
  }

  const provider = getEasyShipProvider(parseEasyShipProviderName(meta.reverse_shipping_provider))
  let courierStatus = ""
  try {
    const payload = await provider.trackByAwb(awb)
    courierStatus = normalizeTrackingStatus(extractTrackingStatus(payload))
  } catch (error: any) {
    await returnService.updateReturnRequests({
      id: request.id,
      metadata: {
        ...meta,
        reverse_tracking_checked_at: new Date().toISOString(),
        reverse_tracking_error: error?.message || "Tracking unavailable",
      },
    })
    return { updated: false, status: request.shiprocket_status || status }
  }

  const now = new Date().toISOString()
  let nextStatus = status
  if (RECEIVED_STATUSES.has(courierStatus) && status !== "received") {
    if (status === "pickup_initiated") await returnService.markPickedUp(request.id)
    await returnService.markReceived(request.id)
    nextStatus = "received"
  } else if (PICKED_STATUSES.has(courierStatus) && status === "pickup_initiated") {
    await returnService.markPickedUp(request.id)
    nextStatus = "picked_up"
  }

  const latest = (await returnService.listReturnRequests({ id: request.id }))[0] || request
  const latestMeta = getReturnMetadata(latest)
  await returnService.updateReturnRequests({
    id: request.id,
    shiprocket_status: courierStatus || latest.shiprocket_status || null,
    metadata: {
      ...latestMeta,
      reverse_tracking_checked_at: now,
      reverse_tracking_error: null,
      reverse_courier_status: courierStatus || null,
    },
  })

  if (nextStatus !== status && latest.order_id) {
    await syncOrderReturnMetadata(input.container, latest.order_id, {
      id: latest.id,
      type: latest.type,
      status: nextStatus,
      reason: latest.reason,
      created_at: latest.created_at,
    })
  }

  return {
    updated: courierStatus !== String(request.shiprocket_status || "") || nextStatus !== status,
    status: courierStatus || nextStatus,
  }
}

export async function syncOpenReturnShipments(container: MedusaContainer, limit = 40) {
  const returnService: ReturnModuleService = container.resolve(RETURN_MODULE)
  const requests = await returnService.listReturnRequests(
    { status: ["pickup_initiated", "picked_up"] },
    { take: limit, order: { updated_at: "DESC" } }
  )
  let updated = 0
  for (const request of requests || []) {
    if (!request?.shiprocket_awb) continue
    try {
      const result = await syncReturnShipmentTracking({
        container,
        returnRequestId: request.id,
        maxAgeMs: 8 * 60_000,
      })
      if (result.updated) updated += 1
    } catch (error: any) {
      console.warn(`[return-sync] ${request.id}: ${error?.message || error}`)
    }
  }
  return updated
}

export async function syncOrderShipmentsIfStale(input: {
  container: MedusaContainer
  orderId: string
  maxAgeMs?: number
}) {
  const query = input.container.resolve("query") as {
    graph: (input: Record<string, unknown>) => Promise<{ data?: any[] }>
  }
  const loadOrder = async () => {
    const { data } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "metadata",
        "items.id",
        "items.product_id",
        "items.variant.product_id",
        "fulfillments.id",
        "fulfillments.shipped_at",
        "fulfillments.delivered_at",
        "fulfillments.canceled_at",
      ],
      filters: { id: input.orderId },
    })
    return data?.[0] || null
  }

  let order = await loadOrder()
  if (!order) return {}
  const workflows = getVendorWorkflows(order.metadata)
  const reqLike = { scope: input.container } as MedusaRequest
  const maxAgeMs = input.maxAgeMs ?? 90_000

  for (const [vendorId, workflow] of Object.entries(workflows) as Array<[string, VendorOrderWorkflow]>) {
    if (workflow?.shipping_method !== "easy" && workflow?.shipping_method !== "self") continue
    const awb = workflow.shiprocket_awb || workflow.tracking_number || workflow.self_awb
    if (!awb) continue
    if (checkedRecently(workflow.easy_tracking_checked_at, maxAgeMs)) continue
    const vendorProductIds = await getVendorProductIds(reqLike, vendorId)
    await syncVendorShipmentTracking({
      container: input.container,
      order,
      vendorId,
      vendorProductIds,
      ensureShippedOnMovement: true,
    })
    order = (await loadOrder()) || order
  }

  const returnService: ReturnModuleService = input.container.resolve(RETURN_MODULE)
  const returns = await returnService.listReturnRequests({ order_id: input.orderId })
  for (const request of returns || []) {
    if (!OPEN_RETURN_STATUSES.has(String(request.status || ""))) continue
    await syncReturnShipmentTracking({
      container: input.container,
      returnRequestId: request.id,
      maxAgeMs,
    })
  }

  const fresh = await loadOrder()
  return (fresh?.metadata || {}) as Record<string, unknown>
}
