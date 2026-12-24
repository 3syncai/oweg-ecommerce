import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { syncOrderShipmentsIfStale } from "../../../../../lib/vendor-return-tracking-sync"

/**
 * POST /admin/orders/:id/refresh-tracking
 * Pulls the booked courier status so customer, vendor, and admin see the same update.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const orderId = req.params?.id as string
  if (!orderId) {
    return res.status(400).json({ message: "Order id is required" })
  }

  try {
    const metadata = await syncOrderShipmentsIfStale({
      container: req.scope,
      orderId,
      maxAgeMs: 90_000,
    })
    return res.json({
      ok: true,
      order_id: orderId,
      shiprocket_status: metadata.shiprocket_status || null,
      shiprocket_awb: metadata.shiprocket_awb || null,
      return_request_status: metadata.return_request_status || null,
    })
  } catch (error: any) {
    console.error("[admin refresh-tracking]", error?.message || error)
    return res.status(500).json({
      message: error?.message || "Failed to refresh tracking",
    })
  }
}
