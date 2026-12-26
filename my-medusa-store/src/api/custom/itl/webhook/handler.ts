import { enqueueNotification } from "../../../../services/interakt/outbox"
import { enqueueOrderEmail } from "../../../../services/order-email/outbox"
import { itlNotificationEvent } from "../../../../services/interakt/interakt.service"
import { shippingWebhookAuthError } from "../../../../lib/shipping-webhook-auth"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { Pool } from "pg"
import { forceDummyItlStatus, getItlMode } from "../../../../services/easy-ship"
import {
  getPaymentType,
  getVendorWorkflow,
  getVendorWorkflows,
  mergeVendorWorkflowMetadata,
  normalizeTrackingStatus,
  withCustomerShipmentMirror,
} from "../../../../lib/vendor-order-workflow"
import {
  buildLogisticsStatusPatch,
  normalizeNdrReason,
  validateLogisticsTransition,
} from "../../../../lib/vendor-logistics-status"
import { findShipmentOrder } from "../../../../lib/find-shipment-order"
import { scheduleVendorEarningsOnDelivery } from "../../../../lib/vendor-earnings"

export function verifyItlWebhookSecret(req: MedusaRequest): boolean {
  return shippingWebhookAuthError(req, "itl") === null
}

export async function handleItlWebhook(req: MedusaRequest, res: MedusaResponse) {
  const authError = shippingWebhookAuthError(req, "itl")
  if (authError) return res.status(authError.status).json({ message: authError.message })

  const payload = (req.body || {}) as any
  console.log("[ITL] Webhook payload received")

  const statusRaw =
    payload?.current_status ||
    payload?.status ||
    payload?.data?.current_status ||
    payload?.data?.status ||
    ""
  const status = normalizeTrackingStatus(String(statusRaw || ""))
  const awb = String(
    payload?.awb || payload?.awb_number || payload?.data?.awb || payload?.data?.awb_number || ""
  ).trim()
  const providerOrderId = String(
    payload?.order_id || payload?.data?.order_id || ""
  ).trim()
  const reason = normalizeNdrReason(
    payload?.reason || payload?.ndr_reason || payload?.data?.reason || payload?.data?.ndr_reason
  )

  console.log(
    `[ITL] Webhook status=${status} awb=${awb} order_id=${providerOrderId} reason=${reason || "-"}`
  )

  if (!awb && !providerOrderId) {
    return res.status(400).json({ message: "awb or order_id is required" })
  }

  const forceBypass =
    getItlMode() === "dummy" &&
    (payload?.force === true || payload?.force === "true" || payload?.force === 1)

  const orderModuleService = req.scope.resolve(Modules.ORDER)
  const match = await findShipmentOrder(orderModuleService, awb, providerOrderId)

  if (!match) {
    console.warn(`[ITL] Webhook: no order matched awb=${awb} order_id=${providerOrderId}`)
    return res.json({ received: true, matched: false })
  }

  console.log(`[ITL] Webhook matched order ${match.id}`)
  const metadata = { ...(match.metadata || {}) } as Record<string, any>
  const workflows = getVendorWorkflows(metadata)
  let vendorId: string | null = null

  for (const [vid, wf] of Object.entries(workflows)) {
    const hitsAwb = awb && (wf.shiprocket_awb === awb || wf.tracking_number === awb)
    const hitsOrder =
      providerOrderId && String(wf.shiprocket_order_id || "") === providerOrderId
    if (hitsAwb || hitsOrder) {
      vendorId = vid
      break
    }
  }

  const isCod =
    getPaymentType(match as any) === "PostPaid" ||
    String(metadata.payment_method || "").toLowerCase() === "cod"

  const existingWf = vendorId ? getVendorWorkflow(metadata, vendorId) : null
  const transition = forceBypass
    ? ({ ok: true as const, status })
    : validateLogisticsTransition(status, {
        currentStatus: existingWf?.shiprocket_status || metadata.shiprocket_status,
        currentStage: existingWf?.stage || null,
        isCodOrder: isCod,
        alreadyCashCollected: Boolean(existingWf?.cod_cash_collected_at),
      })

  if (!transition.ok) {
    console.warn(`[ITL] Rejected transition for ${match.id}: ${transition.message}`)
    return res.status(409).json({
      received: true,
      matched: true,
      rejected: true,
      order_id: match.id,
      status: transition.status,
      message: transition.message,
      current_status: existingWf?.shiprocket_status || null,
      current_stage: existingWf?.stage || null,
      is_cod: isCod,
    })
  }

  if (getItlMode() === "dummy" && awb && transition.status) {
    forceDummyItlStatus(awb, transition.status, { reason })
  }

  const isSelfShip = existingWf?.shipping_method === "self"

  const logistics = buildLogisticsStatusPatch({
    status: transition.status,
    reason,
    isCodOrder: isCod,
  })

  // If COD already delivered and cash comes later, keep delivered stage (Easy Ship only)
  if (!isSelfShip && transition.status === "cash_collected" && vendorId) {
    const existing = getVendorWorkflow(metadata, vendorId)
    if (existing.stage === "delivered" || existing.shiprocket_status === "delivered") {
      logistics.stage = "delivered"
    }
  }

  const { should_schedule_earnings: rawShouldScheduleEarnings, ...rawPatch } = logistics
  // Self-ship: tracking-only — never auto-set stage delivered or unlock earnings from ITL
  let patch = rawPatch
  let should_schedule_earnings = rawShouldScheduleEarnings
  if (isSelfShip) {
    const {
      stage: _dropStage,
      shiprocket_delivered_at: _dropDeliveredAt,
      cod_cash_collected_at: _dropCod,
      ...selfSafe
    } = rawPatch
    patch = selfSafe
    should_schedule_earnings = false
  }

  const stampedPatch = {
    ...patch,
    easy_tracking_status: transition.status || null,
    easy_tracking_checked_at: new Date().toISOString(),
  }

  let nextMetadata = metadata
  if (vendorId) {
    nextMetadata = mergeVendorWorkflowMetadata(metadata, vendorId, stampedPatch)
  } else if (!isSelfShip) {
    nextMetadata = {
      ...metadata,
      shiprocket_status: patch.shiprocket_status,
      ...(patch.shiprocket_delivered_at
        ? { shiprocket_delivered_at: patch.shiprocket_delivered_at }
        : {}),
      ...(patch.cod_cash_collected_at
        ? { cod_cash_collected_at: patch.cod_cash_collected_at }
        : {}),
      ...(patch.ndr_reason ? { ndr_reason: patch.ndr_reason } : {}),
      ...(patch.rto_status ? { rto_status: patch.rto_status } : {}),
    }
  }

  nextMetadata = withCustomerShipmentMirror(nextMetadata)
  await orderModuleService.updateOrders(match.id, { metadata: nextMetadata })
  console.log(
    `[ITL] Updated order ${match.id} status=${transition.status} vendor=${vendorId || "root"} self_ship=${isSelfShip}`
  )

  const shouldPay =
    !isSelfShip &&
    (should_schedule_earnings ||
      (transition.status === "cash_collected" && isCod) ||
      (transition.status === "delivered" && !isCod))

  if (shouldPay) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    try {
      if (!vendorId) {
        console.warn(
          `[ITL] Skipping earnings for ${match.id}: could not resolve vendor for shipment`
        )
      }
      const result = vendorId
        ? await scheduleVendorEarningsOnDelivery(match.id, pool, { vendorId })
        : { scheduled: 0, vendors: [], skipped_unscoped: true }
      console.log(`[ITL] Vendor earnings scheduled for ${match.id}:`, result)
    } catch (earningsErr) {
      console.error(`[ITL] Failed to schedule vendor earnings for ${match.id}:`, earningsErr)
    } finally {
      await pool.end().catch(() => {})
    }

    if (transition.status === "delivered" || transition.status === "cash_collected") {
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
              event:
                transition.status === "cash_collected"
                  ? "order.cod_collected"
                  : "order.delivered",
              status: transition.status,
            }),
          })
        } catch (webhookErr) {
          console.error(`[ITL] storefront delivery webhook failed:`, webhookErr)
        }
      }
    }
  }

  // The existing authenticated handler owns shipment identity and transition validation.
  // Replays may repair a missed enqueue; the database unique key suppresses duplicates.
  const whatsappEvent = itlNotificationEvent(statusRaw)
  const previousStatus = normalizeTrackingStatus(existingWf?.shiprocket_status || metadata.shiprocket_status)
  const staleShipped = whatsappEvent === "order_shipped" &&
    (existingWf?.stage === "delivered" || existingWf?.stage === "cancelled" ||
      ["delivered", "cash_collected", "cancelled", "rto_initiated", "rto_in_transit", "rto_delivered"].includes(previousStatus))
  if (whatsappEvent && !staleShipped && getItlMode() === "live") {
    const shipment = existingWf || metadata
    const [whatsapp, email] = await Promise.allSettled([
      Promise.resolve().then(() => enqueueNotification(req.scope, match.id, whatsappEvent, shipment.tracking_url)),
      enqueueOrderEmail({ orderId: match.id }, whatsappEvent),
    ])
    if (email.status === "rejected") console.warn(`[order-email] ITL webhook enqueue failed order=${match.id}`)
    if (whatsapp.status === "rejected" || email.status === "rejected") {
      // Retry the durable enqueue even after the tracking state was persisted.
      return res.status(503).json({ message: "Notification enqueue unavailable; retry webhook" })
    }
  }

  return res.json({
    received: true,
    matched: true,
    rejected: false,
    order_id: match.id,
    status: transition.status,
    reason,
    is_cod: isCod,
    earnings_scheduled: Boolean(shouldPay),
  })
}
