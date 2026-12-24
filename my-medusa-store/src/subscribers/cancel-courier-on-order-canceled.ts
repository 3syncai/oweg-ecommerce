import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { OrderWorkflowEvents } from "@medusajs/framework/utils"
import { cancelBookedShipmentsForOrder } from "../lib/cancel-booked-shipments"

/**
 * When a customer or admin cancels an order, cancel the Easy Ship courier
 * bookings that admin created for that order (ITL, Shiprocket, ...).
 */
export default async function cancelCourierOnOrderCanceled({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = String(data?.id || "").trim()
  if (!orderId) return

  try {
    const results = await cancelBookedShipmentsForOrder(container, orderId)
    for (const result of results) {
      if (result.cancelled) {
        console.log(
          `[order-cancel-courier] order=${orderId} vendor=${result.vendor_id} provider=${result.provider} awb=${result.awb || "-"} cancelled${result.skipped ? " (dummy)" : ""}`
        )
      } else {
        console.warn(
          `[order-cancel-courier] order=${orderId} vendor=${result.vendor_id} provider=${result.provider} awb=${result.awb || "-"} cancellation failed: ${result.error || "unknown error"}`
        )
      }
    }
  } catch (error: any) {
    console.error(
      `[order-cancel-courier] order=${orderId} could not cancel courier bookings:`,
      error?.message || error
    )
  }
}

export const config: SubscriberConfig = {
  event: OrderWorkflowEvents.CANCELED,
  context: { subscriberId: "cancel-courier-on-order-canceled" },
}
