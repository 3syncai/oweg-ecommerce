import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { requireApprovedVendor } from "../../../_lib/guards"
import {
  getVendorOrderOrRespond,
  getVendorWorkflow,
  setVendorOrderCorsHeaders,
} from "../../../../../lib/vendor-order-workflow"
import {
  fetchPackingLabel,
  PackingLabelError,
  packingLabelProviderName,
  resolveBookedPackingLabelProvider,
} from "../../../../../services/easy-ship/packing-label"

export async function OPTIONS(_req: MedusaRequest, res: MedusaResponse) {
  setVendorOrderCorsHeaders(res)
  return res.status(200).end()
}

/**
 * GET /vendor/orders/:id/packing-label
 * Downloads the packing label PDF from the courier platform the admin used to
 * book this Easy Ship order (ITL, Shiprocket, Ekart, ...).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  setVendorOrderCorsHeaders(res)
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, X-Packing-Label-Provider")

  const auth = await requireApprovedVendor(req, res)
  if (!auth) return

  const orderId = req.params?.id as string
  if (!orderId) return res.status(400).json({ message: "Order id is required" })

  try {
    const result = await getVendorOrderOrRespond(req, res, auth.vendor_id, orderId)
    if (!result) return

    const workflow = getVendorWorkflow(result.order.metadata, auth.vendor_id)
    if (workflow.shipping_method !== "easy") {
      return res.status(409).json({
        message: "Packing label is available only for orders shipped with Easy Shipping",
      })
    }

    const awb = String(workflow.shiprocket_awb || workflow.tracking_number || "").trim()
    const cancelled = workflow.easy_booking_status === "cancelled"
    const booked =
      !cancelled &&
      Boolean(awb) &&
      (workflow.easy_booking_status === "booked" || Boolean(workflow.admin_booked_at) || Boolean(workflow.shiprocket_awb))

    if (!booked) {
      return res.status(409).json({
        message: cancelled
          ? "The courier booking for this order was cancelled, so the packing label is not available"
          : "Packing label is not available until the admin books this packet",
      })
    }

    const provider = resolveBookedPackingLabelProvider(workflow.shipping_provider, awb)
    const label = await fetchPackingLabel({
      provider,
      awb,
      shipmentId: workflow.shiprocket_shipment_id,
      orderId: workflow.shiprocket_order_id,
      storedLabelUrl: workflow.label_url,
      trackingUrl: workflow.tracking_url,
    })

    const reference = String(result.order.display_id || result.order.id).replace(/[^A-Za-z0-9_-]/g, "")
    res.setHeader("Content-Type", "application/pdf")
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Packing-Label-${reference}-${packingLabelProviderName(provider)}.pdf"`
    )
    res.setHeader("X-Packing-Label-Provider", provider)
    res.setHeader("Cache-Control", "no-store")
    return res.status(200).send(label.pdf)
  } catch (error: any) {
    console.error("[vendor packing-label] error:", error?.message || error)
    const status = error instanceof PackingLabelError ? error.status : 500
    return res.status(status).json({
      message: error?.message || "Failed to download packing label",
    })
  }
}
