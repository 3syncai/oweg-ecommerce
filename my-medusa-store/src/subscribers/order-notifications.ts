import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { FulfillmentWorkflowEvents, OrderWorkflowEvents } from "@medusajs/framework/utils"
import { getSharedDbPool } from "../lib/db-pool"
import { notifySafe } from "../lib/notifications/service"
import { listCurrentOrderVendorIds } from "../lib/vendor-cancellation-scope"

type EventData = { id: string; no_notification?: boolean }
type OrderRow = { id: string; customer_id: string | null; display_id: number | null; status: string }

const ref = (order: OrderRow) => (order.display_id == null ? "your order" : `order #${order.display_id}`)

async function loadOrder(orderId: string): Promise<OrderRow | null> {
  const { rows } = await getSharedDbPool().query<OrderRow>(
    `SELECT id,customer_id,display_id,status::text AS status FROM "order"
     WHERE id=$1 AND deleted_at IS NULL AND is_draft_order IS FALSE AND no_notification IS NOT TRUE
       AND COALESCE(metadata->>'checkout_duplicate_suppressed','')<>'true'`,
    [orderId]
  )
  return rows[0] ?? null
}

async function orderForFulfillment(fulfillmentId: string, shipped: boolean): Promise<OrderRow | null> {
  const { rows } = await getSharedDbPool().query<{ order_id: string }>(
    `SELECT link.order_id FROM order_fulfillment link
     JOIN fulfillment f ON f.id=link.fulfillment_id AND f.deleted_at IS NULL AND f.canceled_at IS NULL
     WHERE link.fulfillment_id=$1 AND link.deleted_at IS NULL AND ($2::boolean AND f.shipped_at IS NOT NULL OR NOT $2::boolean AND f.delivered_at IS NOT NULL) LIMIT 1`,
    [fulfillmentId, shipped]
  )
  return rows[0] ? loadOrder(rows[0].order_id) : null
}

export default async function orderNotifications({ event: { name, data } }: SubscriberArgs<EventData>) {
  if (!data?.id || data.no_notification) return

  if (name === OrderWorkflowEvents.PLACED) {
    const order = await loadOrder(data.id)
    if (!order) return
    if (order.customer_id) {
      await notifySafe({
        recipientType: "customer", recipientId: order.customer_id, event: "order_placed",
        title: "Order confirmed", body: `We've received ${ref(order)}. We'll let you know as soon as it ships.`,
        url: `/account/orders/${encodeURIComponent(order.id)}`, data: { order_id: order.id },
        dedupeKey: `order_placed:${order.id}`,
      })
    }
    // One alert per vendor whose products are in the order.
    try {
      const vendorIds = await listCurrentOrderVendorIds(order.id, getSharedDbPool())
      for (const vendorId of vendorIds) {
        await notifySafe({
          recipientType: "vendor", recipientId: vendorId, event: "vendor_new_order",
          title: "New order received", body: `You have a new order${order.display_id == null ? "" : ` (#${order.display_id})`} to accept. Please review and accept it within the deadline.`,
          url: "/orders", data: { order_id: order.id },
          dedupeKey: `vendor_new_order:${order.id}:${vendorId}`,
        })
      }
    } catch {
      console.warn(`[order-notifications] vendor fan-out failed order=${order.id}`)
    }
    return
  }

  if (name === OrderWorkflowEvents.CANCELED) {
    const order = await loadOrder(data.id)
    if (!order) return
    if (order.customer_id) {
      await notifySafe({
        recipientType: "customer", recipientId: order.customer_id, event: "order_cancelled",
        title: "Order cancelled", body: `${ref(order)[0].toUpperCase()}${ref(order).slice(1)} has been cancelled. Any refund will be shown in your order details.`,
        url: `/account/orders/${encodeURIComponent(order.id)}`, data: { order_id: order.id },
        dedupeKey: `order_cancelled:${order.id}`,
      })
    }
    try {
      for (const vendorId of await listCurrentOrderVendorIds(order.id, getSharedDbPool())) {
        await notifySafe({
          recipientType: "vendor", recipientId: vendorId, event: "vendor_order_cancelled",
          title: "Order cancelled", body: `${ref(order)[0].toUpperCase()}${ref(order).slice(1)} was cancelled. Do not ship it.`,
          url: "/orders", data: { order_id: order.id },
          dedupeKey: `vendor_order_cancelled:${order.id}:${vendorId}`,
        })
      }
    } catch {
      console.warn(`[order-notifications] vendor cancel fan-out failed order=${order.id}`)
    }
    return
  }

  if (name === FulfillmentWorkflowEvents.SHIPMENT_CREATED || name === FulfillmentWorkflowEvents.DELIVERY_CREATED) {
    const shipped = name === FulfillmentWorkflowEvents.SHIPMENT_CREATED
    const order = await orderForFulfillment(data.id, shipped)
    if (!order?.customer_id) return
    await notifySafe({
      recipientType: "customer", recipientId: order.customer_id, event: shipped ? "order_shipped" : "order_delivered",
      title: shipped ? "Your package is on its way" : "Package delivered",
      body: shipped ? `A package from ${ref(order)} has shipped. Tap to track it.` : `A package from ${ref(order)} was delivered. Tap to view details.`,
      url: `/account/orders/${encodeURIComponent(order.id)}/track`, data: { order_id: order.id, fulfillment_id: data.id },
      dedupeKey: `${shipped ? "order_shipped" : "order_delivered"}:${data.id}`,
    })
    // Delivered orders become review candidates; the review reminder job handles timing.
  }
}

export const config: SubscriberConfig = {
  event: [
    OrderWorkflowEvents.PLACED, OrderWorkflowEvents.CANCELED,
    FulfillmentWorkflowEvents.SHIPMENT_CREATED, FulfillmentWorkflowEvents.DELIVERY_CREATED,
  ],
  context: { subscriberId: "oweg-order-notifications" },
}
