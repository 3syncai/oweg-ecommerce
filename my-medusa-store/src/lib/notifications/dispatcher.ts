import { randomUUID } from "node:crypto"
import webpush from "web-push"
import type { Pool } from "pg"
import { getSharedDbPool } from "../db-pool"
import { hasPasswordResetMailerConfig } from "../password-reset/config"
import { sendTransactionalEmail } from "../password-reset/mailer"
import { fcmConfigured, sendFcmMessage } from "../web-push/fcm"
import { pushConfigured } from "../web-push/service"
import { retryDelay, safeEndpoint } from "../web-push/validation"
import { renderNotificationEmail } from "./email-template"

const MAX_ATTEMPTS = 5
const STALE_AFTER = "48 hours"
const LOCK_KEY = 74638295

function emailEnabled() {
  return process.env.NOTIFICATION_EMAIL_ENABLED === "true" && hasPasswordResetMailerConfig()
}

function flattenData(data: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value !== null && value !== undefined && /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(key) && !["url", "path", "clickToken", "tag"].includes(key)) {
      out[key] = String(value).slice(0, 200)
    }
  }
  return out
}

type Row = {
  id: string; channel: "push" | "email"; attempts: number; click_token: string; email: string | null
  title: string; body: string; url: string | null; image: string | null; data: Record<string, unknown>
  event_type: string; category: string; recipient_type: "customer" | "vendor" | "admin"; notification_id: string
  endpoint: string | null; p256dh: string | null; auth: string | null; provider: string | null
  sub_active: boolean | null; installed_app: boolean | null
}

/** Claims and sends a bounded batch of queued deliveries. Safe to run from many processes. */
export async function dispatchNotificationBatch(workerPool?: Pool, limit = 20) {
  const webEnabled = pushConfigured() && process.env.WEB_PUSH_ENABLED === "true"
  const fcmEnabled = fcmConfigured() && process.env.FCM_PUSH_ENABLED === "true"
  const mailEnabled = emailEnabled()
  if (!webEnabled && !fcmEnabled && !mailEnabled) return { disabled: true }
  const pool = workerPool || getSharedDbPool()

  // Stop retrying anything that is too old to still be useful.
  await pool.query(
    `UPDATE oweg_notification_delivery SET status='cancelled',error_code='STALE',lease_token=NULL
     WHERE status IN ('pending','sending') AND created_at < now() - $1::interval AND (lease_until IS NULL OR lease_until < now())`,
    [STALE_AFTER]
  )

  const lease = randomUUID()
  const claimed = await pool.query<{ id: string }>(
    `WITH batch AS (
       SELECT id FROM oweg_notification_delivery
       WHERE (status='pending' AND next_attempt<=now() AND attempts<$3) OR (status='sending' AND lease_until<now() AND attempts<$3)
       ORDER BY next_attempt FOR UPDATE SKIP LOCKED LIMIT $2
     ) UPDATE oweg_notification_delivery d SET status='sending',attempts=d.attempts+1,lease_token=$1,lease_until=now()+interval '2 minutes'
       FROM batch WHERE d.id=batch.id RETURNING d.id`,
    [lease, limit, MAX_ATTEMPTS]
  )
  const origin = process.env.ORDER_EMAIL_STOREFRONT_URL || process.env.STOREFRONT_URL || ""
  let sent = 0, failed = 0

  const settle = (id: string, status: string, code: string | null, retryAfterSeconds?: number) =>
    pool.query(
      `UPDATE oweg_notification_delivery SET status=$3,error_code=$4,lease_token=NULL,
         accepted_at=CASE WHEN $3='accepted' THEN now() ELSE accepted_at END,
         next_attempt=CASE WHEN $5::int IS NOT NULL THEN now()+$5*interval '1 second' ELSE next_attempt END
       WHERE id=$1 AND lease_token=$2`,
      [id, lease, status, code, retryAfterSeconds ?? null]
    )

  for (const { id } of claimed.rows) {
    const { rows: [d] } = await pool.query<Row>(
      `SELECT d.id,d.channel,d.attempts,d.click_token,d.email,n.id AS notification_id,n.title,n.body,n.url,n.image,n.data,n.event_type,n.category,n.recipient_type,
              s.endpoint,s.p256dh,s.auth,s.provider,s.active AS sub_active,s.installed_app
       FROM oweg_notification_delivery d JOIN oweg_notification n ON n.id=d.notification_id
       LEFT JOIN oweg_push_subscription s ON s.id=d.subscription_id
       WHERE d.id=$1 AND d.lease_token=$2`,
      [id, lease]
    )
    if (!d) continue
    try {
      if (d.channel === "email") {
        if (!mailEnabled || !d.email) { await settle(d.id, "cancelled", "EMAIL_DISABLED"); continue }
        const content = renderNotificationEmail({ title: d.title, body: d.body, path: d.recipient_type === "admin" ? null : d.url, recipientType: d.recipient_type, origin })
        await sendTransactionalEmail({ to: d.email, subject: content.subject, heading: d.title, intro: d.body, htmlBody: content.html, textBody: content.text })
        await settle(d.id, "accepted", null); sent++
        continue
      }
      // push
      if (!d.sub_active || !d.installed_app || !d.endpoint || !safeEndpoint(d.endpoint)) { await settle(d.id, "cancelled", "SUBSCRIPTION_INACTIVE"); continue }
      const provider = d.provider === "fcm" || d.endpoint.startsWith("fcm:") ? "fcm" : "web_push"
      if ((provider === "fcm" && !fcmEnabled) || (provider === "web_push" && !webEnabled)) { await settle(d.id, "cancelled", provider === "fcm" ? "FCM_DISABLED" : "WEB_PUSH_DISABLED"); continue }
      const url = d.url || "/notifications"
      const tag = `oweg-n-${d.notification_id}`
      const extra = flattenData({ ...d.data, event: d.event_type, notification_id: d.notification_id })
      const ttl = d.category === "offers" || d.category === "alerts" || d.category === "reminders" ? 6 * 3600 : 86400
      if (provider === "fcm") {
        await sendFcmMessage({ token: d.endpoint.slice(4), title: d.title, body: d.body, url, image: d.image, tag, clickToken: d.click_token, ttlSeconds: ttl, extraData: extra })
      } else {
        const payload = JSON.stringify({ title: d.title, body: d.body, url, image: d.image, tag, clickToken: d.click_token, data: extra })
        if (Buffer.byteLength(payload) > 3800) throw Object.assign(new Error("Payload too large"), { statusCode: 413 })
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh!, auth: d.auth! } }, payload, {
          vapidDetails: { subject: process.env.WEB_PUSH_SUBJECT!, publicKey: process.env.WEB_PUSH_PUBLIC_KEY!, privateKey: process.env.WEB_PUSH_PRIVATE_KEY! },
          TTL: ttl, timeout: 4000, urgency: d.category === "orders" || d.category === "returns" ? "high" : "normal",
        })
      }
      await settle(d.id, "accepted", null); sent++
    } catch (error: unknown) {
      const code = Number((error as { statusCode?: number }).statusCode) || 0
      if (d.channel === "push" && (code === 404 || code === 410)) {
        await pool.query(`UPDATE oweg_push_subscription s SET active=false,updated_at=now()
          FROM oweg_notification_delivery x WHERE x.id=$1 AND s.id=x.subscription_id`, [d.id])
      }
      const smtpPermanent = d.channel === "email" && /^5\d\d/.test(String((error as Error).message))
      const retry = !smtpPermanent && (code === 0 || code === 429 || code >= 500) && d.attempts < MAX_ATTEMPTS && code !== 404 && code !== 410
      await settle(d.id, retry ? "pending" : "failed", code ? `HTTP_${code}` : "TRANSPORT_ERROR", retry ? retryDelay(d.attempts) : undefined)
      failed++
    }
  }
  return { processed: claimed.rowCount ?? 0, sent, failed }
}

/** Housekeeping: keep 180 days of inbox, drop old terminal deliveries, prune orphan alerts. */
export async function cleanupNotifications(pool: Pool = getSharedDbPool()) {
  const client = await pool.connect()
  try {
    const lock = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [LOCK_KEY])
    if (!lock.rows[0].locked) return { skipped: true }
    try {
      const notifications = await client.query(`DELETE FROM oweg_notification WHERE id IN (
        SELECT id FROM oweg_notification WHERE created_at < now() - interval '180 days' LIMIT 2000)`)
      await client.query(`UPDATE oweg_product_alert SET active=false WHERE active AND notified_at IS NOT NULL`)
      return { notifications: notifications.rowCount }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined)
    }
  } finally {
    client.release()
  }
}
