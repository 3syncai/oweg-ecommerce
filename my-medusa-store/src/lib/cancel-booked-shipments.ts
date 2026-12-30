import { Modules } from "@medusajs/framework/utils"
import { getEasyShipProvider } from "../services/easy-ship"
import { EkartProvider } from "../services/easy-ship/ekart"
import { ShadowfaxProvider } from "../services/easy-ship/shadowfax"
import { VelocityProvider } from "../services/easy-ship/velocity"
import { XpressbeesProvider } from "../services/easy-ship/xpressbees"
import { ShiprocketEasyShipProvider } from "../services/easy-ship/shiprocket-adapter"
import { ItlProvider } from "../services/easy-ship/itl"
import { DummyItlProvider } from "../services/easy-ship/dummy-itl"
import { getItlMode } from "../services/easy-ship/types"
import {
  getVendorWorkflows,
  mergeVendorWorkflowMetadata,
  type VendorOrderWorkflow,
} from "./vendor-order-workflow"
import { withVendorOrderAssignmentLock } from "./vendor-order-assignment-lock"

export type ShipmentCancelResult = {
  vendor_id: string
  provider: string
  awb: string | null
  cancelled: boolean
  skipped?: boolean
  error?: string
}

type CancelProvider = {
  name: string
  cancelOrders(ids: string[]): Promise<Record<string, unknown>>
}

function text(value: unknown) {
  return value == null ? "" : String(value).trim()
}

function providerForBooking(workflow: VendorOrderWorkflow): CancelProvider {
  const stored = text(workflow.shipping_provider).toLowerCase()
  if (stored === "shiprocket") {
    const Shiprocket = ShiprocketEasyShipProvider as unknown as new () => CancelProvider
    return new Shiprocket()
  }
  if (stored === "ekart") {
    return new EkartProvider()
  }
  if (stored === "xpressbees") {
    return new XpressbeesProvider()
  }
  if (stored === "shadowfax") {
    return new ShadowfaxProvider()
  }
  if (stored === "velocity") {
    return new VelocityProvider()
  }
  if (stored === "itl" || !stored) {
    const configured = getEasyShipProvider()
    if (!stored && configured.name === "shiprocket") return configured
    if (getItlMode() === "live") return new ItlProvider()
    return new DummyItlProvider()
  }
  // Other stored providers are only available when their integration is registered.
  const configured = getEasyShipProvider()
  if (configured.name === stored) return configured
  throw new Error(`Courier provider "${stored}" is not available to cancel this booking`)
}

function bookingIsActive(workflow: VendorOrderWorkflow) {
  if (workflow.shipping_method !== "easy") return false
  if (workflow.easy_booking_status === "cancelled") return false
  const awb = text(workflow.shiprocket_awb || workflow.tracking_number)
  return Boolean(
    awb ||
      workflow.easy_booking_status === "booked" ||
      workflow.admin_booked_at ||
      workflow.shiprocket_order_id
  )
}

function responseRejected(response: Record<string, unknown> | null | undefined) {
  if (!response) return ""
  const status = text(response.status).toLowerCase()
  if (status === "error" || status === "failed" || status === "failure") {
    return text(response.message || response.html_message) || "courier rejected cancellation"
  }
  if (response.success === false) {
    return text(response.message) || "courier rejected cancellation"
  }
  return ""
}

function alreadyCancelled(message: string) {
  return /already\s+(been\s+)?cancel|already cancelled|shipment.*cancelled|order.*cancelled/i.test(message)
}

async function cancelOne(
  vendorId: string,
  workflow: VendorOrderWorkflow
): Promise<{ result: ShipmentCancelResult; patch: VendorOrderWorkflow | null }> {
  const awb = text(workflow.shiprocket_awb || workflow.tracking_number)
  const providerName = text(workflow.shipping_provider).toLowerCase() || "itl"
  const now = new Date().toISOString()
  const base: ShipmentCancelResult = {
    vendor_id: vendorId,
    provider: providerName,
    awb: awb || null,
    cancelled: false,
  }

  if (/DUMMY|ITL-DUMMY|ITL-REV-DUMMY/i.test(awb)) {
    return {
      result: { ...base, cancelled: true, skipped: true },
      patch: cancelledPatch(now, awb),
    }
  }

  try {
    const provider = providerForBooking(workflow)
    const ids =
      provider.name === "shiprocket" && workflow.shiprocket_order_id
        ? [String(workflow.shiprocket_order_id)]
        : awb
          ? [awb]
          : workflow.shiprocket_order_id
            ? [String(workflow.shiprocket_order_id)]
            : []
    if (!ids.length) {
      throw new Error("Booked shipment has no AWB or courier order id to cancel")
    }
    const response = await provider.cancelOrders(ids)
    const rejected = responseRejected(response)
    if (rejected && !alreadyCancelled(rejected)) throw new Error(rejected)

    return {
      result: { ...base, provider: provider.name, cancelled: true },
      patch: cancelledPatch(now, awb),
    }
  } catch (error: any) {
    const message = text(error?.message || error) || "Courier cancellation failed"
    if (alreadyCancelled(message)) {
      return {
        result: { ...base, cancelled: true },
        patch: cancelledPatch(now, awb),
      }
    }
    return {
      result: { ...base, error: message },
      patch: {
        easy_booking_cancel_error: message.slice(0, 500),
        easy_booking_cancel_attempted_at: now,
        easy_booking_cancel_awb: awb || null,
      } as VendorOrderWorkflow,
    }
  }
}

function cancelledPatch(now: string, awb: string): VendorOrderWorkflow {
  return {
    shiprocket_awb: null,
    shiprocket_order_id: null,
    shiprocket_shipment_id: null,
    shiprocket_status: "cancelled",
    tracking_number: null,
    tracking_url: null,
    label_url: null,
    easy_booking_status: "cancelled",
    easy_cancelled_at: now,
    easy_assign_warning: null,
    admin_booked_at: null,
    easy_booking_cancel_error: null,
    easy_booking_cancel_attempted_at: now,
    easy_booking_cancel_awb: awb || null,
    easy_booking_cancelled_by_order_cancellation: true,
  } as VendorOrderWorkflow
}

/**
 * Cancel every active Easy Ship booking on a cancelled order, using the courier
 * platform stored on that vendor's booking.
 */
export async function cancelBookedShipmentsForOrder(
  container: { resolve: (key: string) => any },
  orderId: string
): Promise<ShipmentCancelResult[]> {
  return withVendorOrderAssignmentLock(orderId, async () => {
    const orderModule = container.resolve(Modules.ORDER)
    const order = await orderModule.retrieveOrder(orderId)
    const status = text(order?.status).toLowerCase()
    if (status !== "canceled" && status !== "cancelled") return []

    let metadata = { ...((order?.metadata || {}) as Record<string, unknown>) }
    const results: ShipmentCancelResult[] = []

    for (const [vendorId, workflow] of Object.entries(getVendorWorkflows(metadata))) {
      if (!bookingIsActive(workflow)) continue
      const { result, patch } = await cancelOne(vendorId, workflow)
      results.push(result)
      if (!patch) continue

      // Re-read before writing so concurrent metadata updates are preserved.
      const fresh = await orderModule.retrieveOrder(orderId)
      metadata = mergeVendorWorkflowMetadata(
        (fresh?.metadata || metadata) as Record<string, unknown>,
        vendorId,
        patch
      )
      await orderModule.updateOrders(orderId, { metadata })
    }

    return results
  })
}
