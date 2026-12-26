import type { Pool } from "pg"
import { getSharedDbPool } from "./db-pool"
import { listCurrentOrderVendorIds } from "./vendor-cancellation-scope"
import { withVendorOrderAssignmentLock } from "./vendor-order-assignment-lock"
import {
  ensureVendorDisplayIds,
  getVendorWorkflow,
  mergeVendorWorkflowMetadata,
  resolveVendorDisplayId,
} from "./vendor-order-workflow"
import { isVendorVisibleOrder } from "./vendor-order-visibility"
import { sendVendorNewOrderEmail } from "./vendor-new-order-mailer"

type OrderModule = {
  retrieveOrder: (id: string) => Promise<any>
  updateOrders: (id: string, data: { metadata: Record<string, unknown> }) => Promise<unknown>
}

const EMAIL_RE = /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/

async function lookupVendorEmail(pool: Pool, vendorId: string, fallback?: string | null) {
  const preferred = String(fallback || "").trim()
  if (preferred && EMAIL_RE.test(preferred)) return preferred
  const { rows } = await pool.query<{ email: string | null }>(
    `SELECT email FROM vendor WHERE id=$1 AND deleted_at IS NULL LIMIT 1`,
    [vendorId]
  )
  const email = String(rows[0]?.email || "").trim()
  if (email && EMAIL_RE.test(email)) return email
  const users = await pool.query<{ email: string | null }>(
    `SELECT email FROM vendor_user WHERE vendor_id=$1 AND deleted_at IS NULL AND email IS NOT NULL ORDER BY email LIMIT 1`,
    [vendorId]
  )
  const userEmail = String(users.rows[0]?.email || "").trim()
  return userEmail && EMAIL_RE.test(userEmail) ? userEmail : null
}

/**
 * Emails each current vendor once a paid or COD-confirmed order is visible to them.
 * Safe to call from place, payment recovery, and reassignment: already-sent vendors are skipped.
 */
export async function notifyVendorsOfNewOrder(
  orderId: string,
  orderModule: OrderModule,
  deps: {
    pool?: Pool
    send?: typeof sendVendorNewOrderEmail
  } = {}
) {
  const pool = deps.pool || getSharedDbPool()
  const send = deps.send || sendVendorNewOrderEmail
  const sent: Array<{ vendorId: string; email: string }> = []

  await withVendorOrderAssignmentLock(orderId, async () => {
    const order = await orderModule.retrieveOrder(orderId)
    if (!isVendorVisibleOrder(order)) return
    const status = String(order?.status || "").toLowerCase()
    if (status === "canceled" || status === "cancelled") return

    const vendorIds = await listCurrentOrderVendorIds(orderId, pool)
    if (!vendorIds.length) return

    let metadata = { ...(order.metadata || {}) }
    const withDisplayIds = ensureVendorDisplayIds(metadata, vendorIds, order.display_id)
    metadata = withDisplayIds.metadata
    let changed = withDisplayIds.changed

    for (const vendorId of vendorIds) {
      const workflow = getVendorWorkflow(metadata, vendorId)
      if (workflow.new_order_email_sent_at) continue
      const email = await lookupVendorEmail(pool, vendorId, workflow.vendor_email)
      if (!email) {
        console.warn(`[vendor-new-order-email] missing email order=${orderId} vendor=${vendorId}`)
        continue
      }
      const displayId = resolveVendorDisplayId({ ...order, metadata }, vendorId, workflow)
      try {
        const result = await send({ to: email, orderId: displayId || order.id })
        if (!result.sent) {
          console.warn(`[vendor-new-order-email] skipped order=${orderId} vendor=${vendorId}`)
          continue
        }
        metadata = mergeVendorWorkflowMetadata(metadata, vendorId, {
          new_order_email_sent_at: new Date().toISOString(),
        })
        changed = true
        sent.push({ vendorId, email })
        console.log(`[vendor-new-order-email] sent order=${orderId} vendor=${vendorId}`)
      } catch (error) {
        console.warn(
          `[vendor-new-order-email] send failed order=${orderId} vendor=${vendorId}:`,
          (error as Error).message
        )
      }
    }

    if (changed) {
      await orderModule.updateOrders(orderId, { metadata })
    }
  })

  return { sent }
}

export async function notifyRecentVendorsOfNewOrders(orderModule: OrderModule, pool: Pool = getSharedDbPool()) {
  const { rows } = await pool.query<{ id: string }>(`
    SELECT id FROM "order"
    WHERE deleted_at IS NULL
      AND COALESCE(is_draft_order, false) = false
      AND status <> 'canceled'
      AND created_at > now() - interval '7 days'
      AND updated_at > now() - interval '2 hours'
    ORDER BY updated_at DESC
    LIMIT 50
  `)
  let attempted = 0
  for (const { id } of rows) {
    try {
      await notifyVendorsOfNewOrder(id, orderModule, { pool })
      attempted += 1
    } catch (error) {
      console.warn(`[vendor-new-order-email] recovery failed order=${id}:`, (error as Error).message)
    }
  }
  return { attempted }
}
