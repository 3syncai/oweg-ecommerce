import type { Pool } from "pg"
import { getSharedDbPool } from "../db-pool"
import { listCurrentOrderVendorIds } from "../vendor-cancellation-scope"
import { notifySafe } from "./service"

/**
 * Sweeps turn state that already exists in the database into notifications. They are idempotent
 * (every notification carries a dedupe key), so overlapping runs and retries are safe, and they catch
 * every code path that changes the state, including admin screens and external callbacks.
 */

type Sweep = (pool: Pool) => Promise<number>

/** Go-live cutoff: sweeps never look at events older than this, so old data cannot trigger a blast. */
export function sweepStart(): Date | null {
  const raw = process.env.NOTIFICATIONS_SWEEP_START
  const date = raw ? new Date(raw) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

const RETURN_EVENTS: Record<string, { event: "return_requested" | "return_approved" | "return_rejected" | "return_picked_up" | "refund_processed"; title: string; body: (type: string) => string }> = {
  pending_approval: { event: "return_requested", title: "Request received", body: (t) => `We've received your ${t} request. We'll review it shortly.` },
  approved: { event: "return_approved", title: "Request approved", body: (t) => `Your ${t} request was approved. Pickup details will follow.` },
  rejected: { event: "return_rejected", title: "Request declined", body: (t) => `Your ${t} request couldn't be approved. Open it to see the reason.` },
  picked_up: { event: "return_picked_up", title: "Item picked up", body: () => "We've picked up your item and it's on its way back." },
  refunded: { event: "refund_processed", title: "Refund processed", body: () => "Your refund has been issued. It may take a few days to reflect in your account." },
}

export const sweepReturns: Sweep = async (pool) => {
  const { rows } = await pool.query(
    `SELECT id,order_id,customer_id,type,status FROM return_request
     WHERE deleted_at IS NULL AND updated_at > GREATEST(now() - interval '3 days', $2::timestamptz) AND status = ANY($1::text[]) ORDER BY updated_at LIMIT 200`,
    [Object.keys(RETURN_EVENTS), sweepStart()]
  )
  let count = 0
  for (const row of rows) {
    const def = RETURN_EVENTS[row.status]
    const kind = row.type === "replacement" ? "replacement" : "return"
    const url = `/account/orders/${encodeURIComponent(row.order_id)}`
    const result = await notifySafe({
      recipientType: "customer", recipientId: row.customer_id, event: def.event, title: def.title, body: def.body(kind),
      url, data: { order_id: row.order_id, return_request_id: row.id }, dedupeKey: `return:${row.id}:${row.status}`,
    })
    if (result && !result.deduped) count++
    if (row.status === "pending_approval") {
      try {
        for (const vendorId of await listCurrentOrderVendorIds(row.order_id, pool)) {
          await notifySafe({
            recipientType: "vendor", recipientId: vendorId,
            event: kind === "replacement" ? "vendor_replacement_requested" : "vendor_return_requested",
            title: kind === "replacement" ? "Replacement requested" : "Return requested",
            body: `A customer requested a ${kind} on one of your orders.`, url: "/returns",
            data: { order_id: row.order_id, return_request_id: row.id }, dedupeKey: `vendor_return:${row.id}:${vendorId}`,
          })
        }
      } catch { /* vendor fan-out is best effort */ }
    }
  }
  return count
}

export const sweepVendorOverdue: Sweep = async (pool) => {
  const { rows } = await pool.query(
    `SELECT o.id,o.display_id,w.key AS vendor_id FROM "order" o,
       LATERAL jsonb_each(CASE WHEN jsonb_typeof(o.metadata->'vendor_order_workflows')='object' THEN o.metadata->'vendor_order_workflows' ELSE '{}'::jsonb END) w
     WHERE o.deleted_at IS NULL AND o.status::text NOT IN ('canceled','cancelled') AND o.created_at > now() - interval '30 days'
       AND (w.value->>'acceptance_deadline_at')::timestamptz <= now() AND (w.value->>'acceptance_deadline_at')::timestamptz >= $1::timestamptz
       AND w.value->>'accepted_at' IS NULL
       AND COALESCE(w.value->>'stage','to_accept')='to_accept' LIMIT 200`,
    [sweepStart()]
  )
  let count = 0
  for (const row of rows) {
    const result = await notifySafe({
      recipientType: "vendor", recipientId: row.vendor_id, event: "vendor_acceptance_overdue",
      title: "Order acceptance overdue", body: `Order${row.display_id == null ? "" : ` #${row.display_id}`} is past its acceptance deadline. Accept it now or it may be reassigned.`,
      url: "/orders", data: { order_id: row.id }, dedupeKey: `vendor_overdue:${row.id}:${row.vendor_id}`,
    })
    if (result && !result.deduped) count++
  }
  return count
}

export const sweepVendorPayouts: Sweep = async (pool) => {
  const { rows } = await pool.query(
    `SELECT id,vendor_id,net_amount,currency_code FROM vendor_payout WHERE deleted_at IS NULL AND status='processed' AND updated_at > GREATEST(now() - interval '3 days', $1::timestamptz) LIMIT 200`,
    [sweepStart()]
  )
  let count = 0
  for (const row of rows) {
    const amount = new Intl.NumberFormat("en-IN", { style: "currency", currency: String(row.currency_code || "inr").toUpperCase(), maximumFractionDigits: 2 }).format(Number(row.net_amount) || 0)
    const result = await notifySafe({
      recipientType: "vendor", recipientId: row.vendor_id, event: "vendor_payout_processed",
      title: "Payout processed", body: `A payout of ${amount} has been processed to your bank account.`,
      url: "/payout", data: { payout_id: row.id }, dedupeKey: `vendor_payout:${row.id}`,
    })
    if (result && !result.deduped) count++
  }
  return count
}

export const sweepVendorStock: Sweep = async (pool) => {
  const threshold = Number(process.env.VENDOR_LOW_STOCK_THRESHOLD ?? 5)
  const { rows } = await pool.query(
    `SELECT p.metadata->>'vendor_id' AS vendor_id, pv.id AS variant_id, p.title,
            COALESCE(SUM(il.stocked_quantity - il.reserved_quantity),0)::int AS available
     FROM product p JOIN product_variant pv ON pv.product_id=p.id AND pv.deleted_at IS NULL
     JOIN product_variant_inventory_item l ON l.variant_id=pv.id AND l.deleted_at IS NULL
     JOIN inventory_level il ON il.inventory_item_id=l.inventory_item_id AND il.deleted_at IS NULL
     WHERE p.deleted_at IS NULL AND p.status='published' AND NULLIF(p.metadata->>'vendor_id','') IS NOT NULL
     GROUP BY p.metadata->>'vendor_id', pv.id, p.title HAVING COALESCE(SUM(il.stocked_quantity - il.reserved_quantity),0) <= $1 LIMIT 5000`,
    [threshold]
  )
  // One digest per vendor per week instead of one notification per variant.
  const week = `${new Date().getUTCFullYear()}-w${Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 1)) / (7 * 86400000))}`
  const byVendor = new Map<string, { out: string[]; low: string[] }>()
  for (const row of rows) {
    const entry = byVendor.get(row.vendor_id) ?? { out: [], low: [] }
    ;(row.available <= 0 ? entry.out : entry.low).push(row.title)
    byVendor.set(row.vendor_id, entry)
  }
  let count = 0
  for (const [vendorId, { out, low }] of byVendor) {
    const examples = [...out, ...low].slice(0, 3).join(", ")
    const parts = [out.length ? `${out.length} out of stock` : "", low.length ? `${low.length} running low` : ""].filter(Boolean).join(" and ")
    const result = await notifySafe({
      recipientType: "vendor", recipientId: vendorId, event: out.length ? "vendor_out_of_stock" : "vendor_low_stock",
      title: "Inventory needs attention", body: `${parts} (${examples}${out.length + low.length > 3 ? ", …" : ""}). Update your inventory to keep selling.`,
      url: "/inventory", data: { out_of_stock: out.length, low_stock: low.length }, dedupeKey: `vendor_stock:${vendorId}:${week}`,
    })
    if (result && !result.deduped) count++
  }
  return count
}

export const sweepReviewRequests: Sweep = async (pool) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (o.id) o.id,o.customer_id,o.display_id FROM fulfillment f
     JOIN order_fulfillment l ON l.fulfillment_id=f.id AND l.deleted_at IS NULL
     JOIN "order" o ON o.id=l.order_id AND o.deleted_at IS NULL AND o.customer_id IS NOT NULL AND o.no_notification IS NOT TRUE
     WHERE f.deleted_at IS NULL AND f.canceled_at IS NULL AND f.delivered_at BETWEEN GREATEST(now() - interval '10 days', $1::timestamptz) AND now() - interval '3 days'
     ORDER BY o.id LIMIT 200`,
    [sweepStart()]
  )
  let count = 0
  for (const row of rows) {
    const result = await notifySafe({
      recipientType: "customer", recipientId: row.customer_id, event: "review_request",
      title: "How was your order?", body: "Share a quick review to help other shoppers.",
      url: `/account/orders/${encodeURIComponent(row.id)}`, data: { order_id: row.id }, dedupeKey: `review_request:${row.id}`,
    })
    if (result && !result.deduped) count++
  }
  return count
}

export const sweepAbandonedCarts: Sweep = async (pool) => {
  const { rows } = await pool.query(
    `SELECT c.id,c.customer_id,(SELECT count(*) FROM cart_line_item i WHERE i.cart_id=c.id AND i.deleted_at IS NULL)::int AS items
     FROM cart c WHERE c.deleted_at IS NULL AND c.completed_at IS NULL AND c.customer_id IS NOT NULL
       AND c.updated_at BETWEEN GREATEST(now() - interval '24 hours', $1::timestamptz) AND now() - interval '2 hours'
       AND NOT EXISTS (SELECT 1 FROM "order" o WHERE o.customer_id=c.customer_id AND o.created_at > c.updated_at)
     LIMIT 200`,
    [sweepStart()]
  )
  let count = 0
  for (const row of rows) {
    if (!row.items) continue
    const result = await notifySafe({
      recipientType: "customer", recipientId: row.customer_id, event: "cart_abandoned",
      title: "You left something behind", body: `You have ${row.items} item${row.items === 1 ? "" : "s"} waiting in your cart.`,
      url: "/cart", data: { cart_id: row.id }, dedupeKey: `cart_abandoned:${row.id}`,
    })
    if (result && !result.deduped) count++
  }
  return count
}

export const sweepProductAlerts: Sweep = async (pool) => {
  let count = 0
  const stock = await pool.query(
    `SELECT a.id,a.customer_id,a.variant_id,p.id AS product_id,p.title,p.handle FROM oweg_product_alert a
     JOIN product_variant pv ON pv.id=a.variant_id AND pv.deleted_at IS NULL JOIN product p ON p.id=pv.product_id AND p.deleted_at IS NULL AND p.status='published'
     WHERE a.active AND a.kind='back_in_stock' AND COALESCE((
       SELECT SUM(il.stocked_quantity - il.reserved_quantity) FROM product_variant_inventory_item l
       JOIN inventory_level il ON il.inventory_item_id=l.inventory_item_id AND il.deleted_at IS NULL
       WHERE l.variant_id=pv.id AND l.deleted_at IS NULL),0) > 0 LIMIT 200`
  )
  for (const row of stock.rows) {
    const result = await notifySafe({
      recipientType: "customer", recipientId: row.customer_id, event: "back_in_stock",
      title: "Back in stock", body: `${row.title} is available again. Grab it before it sells out.`,
      url: `/products/${encodeURIComponent(row.handle)}`, data: { product_id: row.product_id, variant_id: row.variant_id },
      dedupeKey: `back_in_stock:${row.id}:${new Date().toISOString().slice(0, 10)}`,
    })
    if (result) { await pool.query(`UPDATE oweg_product_alert SET active=false,notified_at=now() WHERE id=$1`, [row.id]); if (!result.deduped) count++ }
  }
  const price = await pool.query(
    `SELECT a.id,a.customer_id,a.variant_id,a.baseline_price,a.target_price,p.id AS product_id,p.title,p.handle,cur.amount AS current_price
     FROM oweg_product_alert a JOIN product_variant pv ON pv.id=a.variant_id AND pv.deleted_at IS NULL
     JOIN product p ON p.id=pv.product_id AND p.deleted_at IS NULL AND p.status='published'
     JOIN LATERAL (SELECT MIN(pr.amount) AS amount FROM product_variant_price_set l JOIN price pr ON pr.price_set_id=l.price_set_id AND pr.deleted_at IS NULL AND pr.currency_code='inr'
       WHERE l.variant_id=pv.id AND l.deleted_at IS NULL) cur ON cur.amount IS NOT NULL
     WHERE a.active AND a.kind='price_drop' AND (cur.amount <= COALESCE(a.target_price, a.baseline_price * 0.95)) AND cur.amount < a.baseline_price LIMIT 200`
  )
  for (const row of price.rows) {
    const now = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(row.current_price))
    const result = await notifySafe({
      recipientType: "customer", recipientId: row.customer_id, event: "price_drop",
      title: "Price drop", body: `${row.title} is now ${now}.`, url: `/products/${encodeURIComponent(row.handle)}`,
      data: { product_id: row.product_id, variant_id: row.variant_id }, dedupeKey: `price_drop:${row.id}:${Math.round(Number(row.current_price))}`,
    })
    if (result) { await pool.query(`UPDATE oweg_product_alert SET active=false,notified_at=now() WHERE id=$1`, [row.id]); if (!result.deduped) count++ }
  }
  return count
}

/** Single shared inbox for operations staff. Email goes to ADMIN_OPS_ALERT_EMAIL when set. */
export const ADMIN_OPS_RECIPIENT = "ops"

export const sweepAdminOps: Sweep = async (pool) => {
  const email = process.env.ADMIN_OPS_ALERT_EMAIL?.trim() || null
  let count = 0
  const send = async (input: Parameters<typeof notifySafe>[0]) => {
    const result = await notifySafe({ ...input, recipientType: "admin", recipientId: ADMIN_OPS_RECIPIENT, email })
    if (result && !result.deduped) count++
  }

  // Payment worker tasks that gave up (also covers refund work).
  const dead = await pool.query(
    `SELECT id,kind,aggregate_id,last_error FROM payment_work WHERE state='dead' AND updated_at > now() - interval '3 days' ORDER BY updated_at DESC LIMIT 100`
  )
  for (const row of dead.rows) {
    const refund = /refund/i.test(row.kind)
    await send({
      recipientType: "admin", recipientId: ADMIN_OPS_RECIPIENT, event: refund ? "admin_refund_failed" : "admin_payment_failure",
      title: refund ? "Refund processing failed" : "Payment processing failed",
      body: `Task ${row.kind} for ${row.aggregate_id} stopped after repeated failures${row.last_error ? `: ${String(row.last_error).slice(0, 160)}` : "."} Review it in Payment Health.`,
      url: "/payment-health", data: { work_id: row.id, aggregate_id: row.aggregate_id }, dedupeKey: `admin_payment_work:${row.id}`,
    })
  }

  // Captured-payment reconciliation that keeps erroring.
  const capture = await pool.query(
    `SELECT order_id,last_error FROM checkout_capture_watch WHERE state='pending' AND last_error IS NOT NULL AND last_checked_at > now() - interval '3 days' LIMIT 100`
  )
  for (const row of capture.rows) {
    await send({
      recipientType: "admin", recipientId: ADMIN_OPS_RECIPIENT, event: "admin_payment_failure",
      title: "Payment capture needs attention", body: `Order ${row.order_id} could not be reconciled: ${String(row.last_error).slice(0, 160)}`,
      url: "/payment-health", data: { order_id: row.order_id }, dedupeKey: `admin_capture:${row.order_id}`,
    })
  }

  // Vendor payouts that failed.
  const payouts = await pool.query(
    `SELECT id,vendor_id,net_amount,failure_reason FROM vendor_payout WHERE deleted_at IS NULL AND status='failed' AND updated_at > now() - interval '3 days' LIMIT 100`
  )
  for (const row of payouts.rows) {
    await send({
      recipientType: "admin", recipientId: ADMIN_OPS_RECIPIENT, event: "admin_payout_failed",
      title: "Vendor payout failed", body: `Payout ${row.id} for vendor ${row.vendor_id} failed${row.failure_reason ? `: ${String(row.failure_reason).slice(0, 160)}` : "."}`,
      url: "/vendor-payouts", data: { payout_id: row.id, vendor_id: row.vendor_id }, dedupeKey: `admin_payout_failed:${row.id}`,
    })
  }

  // Notification delivery trouble: many failures in the last hour.
  const failing = await pool.query(
    `SELECT channel,count(*)::int AS failed FROM oweg_notification_delivery WHERE status='failed' AND created_at > now() - interval '1 hour' GROUP BY channel HAVING count(*) >= $1`,
    [Number(process.env.ADMIN_DELIVERY_FAILURE_THRESHOLD ?? 10)]
  )
  const hour = new Date().toISOString().slice(0, 13)
  for (const row of failing.rows) {
    await send({
      recipientType: "admin", recipientId: ADMIN_OPS_RECIPIENT, event: "admin_delivery_failing",
      title: `${row.channel === "push" ? "Push" : "Email"} delivery is failing`,
      body: `${row.failed} ${row.channel} notifications failed in the last hour. Check provider credentials and configuration.`,
      data: { channel: row.channel }, dedupeKey: `admin_delivery:${row.channel}:${hour}`,
    })
  }
  return count
}

export const SWEEPS: Record<string, Sweep> = {
  admin_ops: sweepAdminOps,
  returns: sweepReturns,
  vendor_overdue: sweepVendorOverdue,
  vendor_payouts: sweepVendorPayouts,
  vendor_stock: sweepVendorStock,
  review_requests: sweepReviewRequests,
  abandoned_carts: sweepAbandonedCarts,
  product_alerts: sweepProductAlerts,
}

/** Runs each sweep independently so one bad query never blocks the others. */
export async function runNotificationSweeps(pool: Pool = getSharedDbPool(), only?: string[]) {
  const results: Record<string, number | string> = {}
  // Off unless explicitly enabled with a go-live time.
  if (process.env.NOTIFICATIONS_ENABLED !== "true" || !sweepStart()) return results
  for (const [name, sweep] of Object.entries(SWEEPS)) {
    if (only && !only.includes(name)) continue
    try { results[name] = await sweep(pool) } catch (error) {
      results[name] = "error"
      console.warn(`[notification-sweep] ${name} failed: ${(error as Error).message}`)
    }
  }
  return results
}
