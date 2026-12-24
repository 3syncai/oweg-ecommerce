import { shippingWebhookAuthError } from "../../../../lib/shipping-webhook-auth"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { Pool } from "pg"
import ReturnModuleService from "../../../../modules/returns/service"
import { RETURN_MODULE } from "../../../../modules/returns"
import { syncOrderReturnMetadata } from "../../../../services/sync-order-return-metadata"
import { scheduleVendorEarningsOnDelivery } from "../../../../lib/vendor-earnings"
import {
  getVendorWorkflows,
  mergeVendorWorkflowMetadata,
  resolveVendorIdFromShipmentMetadata,
  withCustomerShipmentMirror,
} from "../../../../lib/vendor-order-workflow"

function normalizeStatus(status: string) {
  const normalized = status.trim().toLowerCase()
  if (normalized.includes("picked")) return "picked_up"
  if (normalized.includes("delivered")) return "delivered"
  if (normalized.includes("transit")) return "in_transit"
  if (normalized.includes("out for")) return "out_for_delivery"
  if (normalized.includes("pickup")) return "pickup_initiated"
  return normalized.replace(/\s+/g, "_")
}

export function verifyShiprocketWebhookSecret(req: MedusaRequest): boolean {
  return shippingWebhookAuthError(req, "shiprocket") === null
}

export async function handleShiprocketWebhook(req: MedusaRequest, res: MedusaResponse) {
  const authError = shippingWebhookAuthError(req, "shiprocket")
  if (authError) return res.status(authError.status).json({ message: authError.message })

  const payload = req.body as any
  console.log("[Shiprocket] Webhook payload received")
  const statusRaw =
    payload?.current_status ||
    payload?.status ||
    payload?.data?.current_status ||
    payload?.data?.status ||
    ""
  const status = normalizeStatus(String(statusRaw || ""))
  const awb = payload?.awb || payload?.data?.awb
  const shiprocketOrderId = payload?.order_id || payload?.data?.order_id
  console.log(`[Shiprocket] Webhook status=${status} awb=${awb} order_id=${shiprocketOrderId}`)

  const returnService: ReturnModuleService = req.scope.resolve(RETURN_MODULE)
  const orderModuleService = req.scope.resolve(Modules.ORDER)

  let updatedReturn: any = null

  if (awb) {
    const requests = await returnService.listReturnRequests({ shiprocket_awb: String(awb) })
    if (requests.length) {
      const request = requests[0]
      console.log(`[Return] Webhook matched return ${request.id}`)
      if (status === "picked_up") {
        await returnService.markPickedUp(request.id)
      } else if (status === "delivered") {
        await returnService.markReceived(request.id)
      } else {
        await returnService.updateReturnRequests({
          id: request.id,
          status,
          shiprocket_status: status,
        })
      }
      console.log(`[Return] Updated return ${request.id} with status ${status}`)
      const latest = await returnService.listReturnRequests({ id: request.id })
      updatedReturn = latest[0] || request
      if (updatedReturn?.order_id) {
        await syncOrderReturnMetadata(req.scope, updatedReturn.order_id, {
          id: updatedReturn.id,
          type: updatedReturn.type,
          status: updatedReturn.status,
          reason: updatedReturn.reason,
          created_at: updatedReturn.created_at,
        })
      }
    }
  }

  if (!updatedReturn && (shiprocketOrderId || awb)) {
    const orders = await orderModuleService.listOrders({})
    const match = orders.find((order: any) => {
      const metadata = order.metadata || {}
      if (
        (shiprocketOrderId && metadata.shiprocket_order_id === shiprocketOrderId) ||
        (awb && metadata.shiprocket_awb === awb)
      ) {
        return true
      }
      const workflows = getVendorWorkflows(metadata)
      return Object.values(workflows).some((wf) => {
        if (awb && (wf.shiprocket_awb === awb || wf.tracking_number === awb || wf.self_awb === awb)) {
          return true
        }
        if (shiprocketOrderId && String(wf.shiprocket_order_id || "") === String(shiprocketOrderId)) {
          return true
        }
        return false
      })
    })
    if (match) {
      console.log(`[Order] Webhook matched order ${match.id}`)
      const metadata = { ...(match.metadata || {}) } as Record<string, unknown>
      const vendorId = resolveVendorIdFromShipmentMetadata(metadata, {
        awb: awb ? String(awb) : null,
        shiprocketOrderId: shiprocketOrderId != null ? String(shiprocketOrderId) : null,
      })
      const workflows = getVendorWorkflows(metadata)
      const matchedWorkflow = vendorId ? workflows[vendorId] : null
      const isSelfShip = matchedWorkflow?.shipping_method === "self"
      const deliveredAt = new Date().toISOString()

      // Self-ship: tracking display only — never auto-advance stage or unlock earnings.
      // Vendor POST /delivered (or admin) is the only path that marks self-ship delivered.
      let nextMetadata: Record<string, unknown> = {
        ...metadata,
        ...(isSelfShip
          ? {}
          : {
              shiprocket_status: status,
              ...(status === "delivered" ? { shiprocket_delivered_at: deliveredAt } : {}),
            }),
      }
      if (vendorId && status === "delivered" && !isSelfShip) {
        nextMetadata = mergeVendorWorkflowMetadata(nextMetadata, vendorId, {
          stage: "delivered",
          shiprocket_status: "delivered",
          shiprocket_delivered_at: deliveredAt,
        })
      } else if (vendorId) {
        // Always refresh tracking display fields for the matched vendor slice
        nextMetadata = mergeVendorWorkflowMetadata(nextMetadata, vendorId, {
          shiprocket_status: status || matchedWorkflow?.shiprocket_status || null,
          easy_tracking_status: status || null,
          easy_tracking_checked_at: deliveredAt,
          ...(isSelfShip
            ? {}
            : status === "delivered"
              ? { shiprocket_delivered_at: deliveredAt }
              : {}),
        })
      }
      await orderModuleService.updateOrders(match.id, {
        metadata: withCustomerShipmentMirror(nextMetadata),
      })
      console.log(
        `[Order] Updated order ${match.id} metadata with status ${status} vendor=${vendorId || "unresolved"} self_ship=${isSelfShip}`
      )

      // Easy Ship only: unlock earnings + storefront coins when carrier says delivered
      if (status === "delivered" && !isSelfShip) {
        const pool = new Pool({ connectionString: process.env.DATABASE_URL })
        try {
          if (!vendorId) {
            console.warn(
              `[Order] Skipping earnings for ${match.id}: could not resolve vendor for shipment`
            )
          }
          const result = vendorId
            ? await scheduleVendorEarningsOnDelivery(match.id, pool, { vendorId })
            : { scheduled: 0, vendors: [], skipped_unscoped: true }
          console.log(`[Order] Vendor earnings scheduled for ${match.id}:`, result)
        } catch (earningsErr) {
          console.error(
            `[Order] Failed to schedule vendor earnings for ${match.id}:`,
            earningsErr
          )
        } finally {
          await pool.end().catch(() => {})
        }

        const frontendUrl = process.env.STOREFRONT_URL || process.env.NEXT_PUBLIC_APP_URL
        if (frontendUrl) {
          try {
            await fetch(`${frontendUrl}/api/webhooks/order-delivered`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-webhook-secret": process.env.MEDUSA_WEBHOOK_SECRET || "",
              },
              body: JSON.stringify({
                order_id: match.id,
                event: "order.delivered",
                vendor_id: vendorId,
              }),
            })
          } catch (webhookErr) {
            console.error(`[Order] storefront delivery webhook failed:`, webhookErr)
          }
        }
      } else if (status === "delivered" && isSelfShip) {
        console.log(
          `[Order] Skipping self-ship auto-deliver for ${match.id} vendor=${vendorId} (awaiting vendor Mark Delivered)`
        )
      }
    }
  }

  return res.json({ received: true })
}
