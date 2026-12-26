import { randomUUID } from "node:crypto"
import type { Pool } from "pg"
import { getSharedDbPool } from "../db-pool"
import { safeDestination, safeImage } from "../web-push/validation"
import {
  CATEGORIES, DEFAULT_QUIET_END_IST, DEFAULT_QUIET_START_IST, EVENTS,
  MAX_PUSH_PER_DAY_NON_TRANSACTIONAL, type Channel, type EventType, type RecipientType,
} from "./catalog"

type Db = Pick<Pool, "query">

export type NotifyInput = {
  recipientType: RecipientType
  recipientId: string
  event: EventType
  title: string
  body: string
  /** Storefront/portal path starting with "/". */
  url?: string
  image?: string | null
  /** Structured payload for deep links, e.g. { order_id }. Delivered with push and stored in the inbox. */
  data?: Record<string, string | number | boolean | null>
  /** Same key twice = one notification. Always set it for event-driven sends. */
  dedupeKey?: string
  /** Optional override for the recipient email (otherwise looked up). */
  email?: string | null
}

export type NotifyResult = { id: string | null; deduped: boolean; channels: Channel[] }

/** Master switch. Nothing is created, queued or sent unless NOTIFICATIONS_ENABLED=true. */
export function notificationsEnabled() {
  return process.env.NOTIFICATIONS_ENABLED === "true"
}

/**
 * Canary mode: when NOTIFICATIONS_CANARY_IDS is set (comma-separated customer/vendor ids), push and email
 * go only to those recipients. Everyone else still gets the in-app inbox row.
 */
export function externalDeliveryAllowed(recipientId: string) {
  const raw = process.env.NOTIFICATIONS_CANARY_IDS?.trim()
  if (!raw) return true
  return raw.split(",").map((id) => id.trim()).filter(Boolean).includes(recipientId)
}

const EMAIL_RE = /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/

/** Hour (0-23) in IST for quiet hours. */
function istHour(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(date)) % 24
}

export function inQuietHours(start: number, end: number, hour = istHour()) {
  if (start === end) return false
  return start < end ? hour >= start && hour < end : hour >= start || hour < end
}

/** Seconds until the quiet window ends (IST), at hour granularity. */
export function secondsUntilQuietEnd(end: number, now = new Date()) {
  const hour = istHour(now)
  const minutes = Number(new Intl.DateTimeFormat("en-GB", { minute: "2-digit", timeZone: "Asia/Kolkata" }).format(now))
  const hoursAhead = (end - hour + 24) % 24 || 24
  return hoursAhead * 3600 - minutes * 60
}

async function lookupEmail(db: Db, type: RecipientType, id: string): Promise<string | null> {
  if (type === "customer") {
    const { rows } = await db.query(`SELECT email FROM customer WHERE id=$1 AND deleted_at IS NULL`, [id])
    return rows[0]?.email ?? null
  }
  if (type === "vendor") {
    const { rows } = await db.query(`SELECT email FROM vendor WHERE id=$1 AND deleted_at IS NULL`, [id])
    return rows[0]?.email ?? null
  }
  return null
}

/**
 * Single entry point for every notification. Creates the inbox row, then queues push/email
 * deliveries according to the event definition and the recipient's preferences.
 * Never throws for business reasons: callers in subscribers must not break order flows.
 */
export async function notify(input: NotifyInput, db: Db = getSharedDbPool()): Promise<NotifyResult> {
  if (!notificationsEnabled()) return { id: null, deduped: false, channels: [] }
  const def = EVENTS[input.event]
  const category = CATEGORIES[def.category]
  if (!def || category.recipient !== input.recipientType) {
    throw new Error(`event ${input.event} is not valid for ${input.recipientType}`)
  }
  const url = input.url && safeDestination(input.url) ? input.url : null
  const image = input.image && safeImage(input.image) ? input.image : null
  const title = input.title.trim().slice(0, 120)
  const body = input.body.trim().slice(0, 400)
  if (!title || !body) throw new Error("title and body are required")

  const { rows: prefRows } = await db.query(
    `SELECT push,email,in_app FROM oweg_notification_preference WHERE recipient_type=$1 AND recipient_id=$2 AND category=$3`,
    [input.recipientType, input.recipientId, def.category]
  )
  const pref = prefRows[0] ?? { push: true, email: true, in_app: true }
  const external = externalDeliveryAllowed(input.recipientId)
  const wants = (channel: Channel) => (def.channels as readonly Channel[]).includes(channel) &&
    (channel === "in_app" ? (category.transactional || pref.in_app) : external && pref[channel])

  const id = randomUUID()
  const inserted = await db.query(
    `INSERT INTO oweg_notification(id,recipient_type,recipient_id,category,event_type,title,body,url,image,data,dedupe_key,archived_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,CASE WHEN $12::boolean THEN NULL ELSE now() END)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`,
    [id, input.recipientType, input.recipientId, def.category, input.event, title, body, url, image,
      JSON.stringify(input.data ?? {}), input.dedupeKey ?? null, wants("in_app")]
  )
  if (!inserted.rowCount) return { id: null, deduped: true, channels: [] }

  const channels: Channel[] = []
  if (wants("in_app")) channels.push("in_app")

  // Push: only customers have registered devices today.
  if (wants("push") && input.recipientType === "customer") {
    let delayUntilSeconds = 0
    let allowed = true
    if (!category.transactional) {
      const { rows: [setting] } = await db.query(
        `SELECT quiet_start,quiet_end FROM oweg_notification_setting WHERE recipient_type=$1 AND recipient_id=$2`,
        [input.recipientType, input.recipientId]
      )
      const start = setting?.quiet_start ?? DEFAULT_QUIET_START_IST
      const end = setting?.quiet_end ?? DEFAULT_QUIET_END_IST
      if (inQuietHours(start, end)) delayUntilSeconds = secondsUntilQuietEnd(end)
      const { rows: [sent] } = await db.query(
        `SELECT count(DISTINCT n.id)::int AS count FROM oweg_notification n
         JOIN oweg_notification_delivery d ON d.notification_id=n.id AND d.channel='push'
         WHERE n.recipient_type=$1 AND n.recipient_id=$2 AND n.id<>$3 AND n.category IN (
           SELECT key FROM (VALUES ('alerts'),('reminders'),('offers')) AS c(key))
         AND n.created_at>now()-interval '24 hours'`,
        [input.recipientType, input.recipientId, id]
      )
      allowed = (sent?.count ?? 0) < MAX_PUSH_PER_DAY_NON_TRANSACTIONAL
    }
    if (allowed) {
      const queued = await db.query(
        `INSERT INTO oweg_notification_delivery(id,notification_id,channel,subscription_id,next_attempt,click_token)
         SELECT gen_random_uuid(),$1,'push',s.id,now()+$3*interval '1 second',gen_random_uuid()
         FROM oweg_push_subscription s JOIN customer c ON c.id=s.customer_id AND c.deleted_at IS NULL
         WHERE s.customer_id=$2 AND s.active AND s.installed_app`,
        [id, input.recipientId, delayUntilSeconds]
      )
      if (queued.rowCount) channels.push("push")
    }
  }

  if (wants("email")) {
    const email = (input.email ?? (await lookupEmail(db, input.recipientType, input.recipientId)))?.trim()
    if (email && EMAIL_RE.test(email)) {
      await db.query(
        `INSERT INTO oweg_notification_delivery(id,notification_id,channel,email,click_token) VALUES(gen_random_uuid(),$1,'email',$2,gen_random_uuid())`,
        [id, email]
      )
      channels.push("email")
    }
  }
  return { id, deduped: false, channels }
}

/** Fire-and-forget wrapper for subscribers/jobs: logs failures and never rejects. */
export async function notifySafe(input: NotifyInput, db?: Db): Promise<NotifyResult | null> {
  try {
    return await notify(input, db)
  } catch (error) {
    console.warn(`[notify] failed event=${input.event} recipient=${input.recipientType}:${input.recipientId}`, (error as Error).message)
    return null
  }
}

// ---------- Inbox ----------

export async function listInbox(type: RecipientType, id: string, opts: { offset?: number; limit?: number; unreadOnly?: boolean; category?: string } = {}, db: Db = getSharedDbPool()) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50)
  const { rows } = await db.query(
    `SELECT id,category,event_type,title,body,url,image,data,read_at,created_at FROM oweg_notification
     WHERE recipient_type=$1 AND recipient_id=$2 AND archived_at IS NULL
       AND ($3::boolean IS NOT TRUE OR read_at IS NULL) AND ($4::text IS NULL OR category=$4)
     ORDER BY created_at DESC,id DESC LIMIT $5 OFFSET $6`,
    [type, id, opts.unreadOnly ?? false, opts.category ?? null, limit + 1, opts.offset ?? 0]
  )
  return { notifications: rows.slice(0, limit), has_more: rows.length > limit }
}

export async function unreadCount(type: RecipientType, id: string, db: Db = getSharedDbPool()) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS count FROM oweg_notification WHERE recipient_type=$1 AND recipient_id=$2 AND read_at IS NULL AND archived_at IS NULL`,
    [type, id]
  )
  return rows[0].count as number
}

export async function markRead(type: RecipientType, id: string, ids: string[] | "all", db: Db = getSharedDbPool()) {
  if (ids === "all") {
    await db.query(`UPDATE oweg_notification SET read_at=now() WHERE recipient_type=$1 AND recipient_id=$2 AND read_at IS NULL`, [type, id])
  } else if (ids.length) {
    await db.query(`UPDATE oweg_notification SET read_at=now() WHERE recipient_type=$1 AND recipient_id=$2 AND id=ANY($3::uuid[]) AND read_at IS NULL`, [type, id, ids])
  }
}

export async function archive(type: RecipientType, id: string, ids: string[] | "all", db: Db = getSharedDbPool()) {
  if (ids === "all") {
    await db.query(`UPDATE oweg_notification SET archived_at=now(),read_at=COALESCE(read_at,now()) WHERE recipient_type=$1 AND recipient_id=$2 AND archived_at IS NULL`, [type, id])
  } else if (ids.length) {
    await db.query(`UPDATE oweg_notification SET archived_at=now(),read_at=COALESCE(read_at,now()) WHERE recipient_type=$1 AND recipient_id=$2 AND id=ANY($3::uuid[]) AND archived_at IS NULL`, [type, id, ids])
  }
}

// ---------- Preferences ----------

export async function getPreferences(type: RecipientType, id: string, db: Db = getSharedDbPool()) {
  const [{ rows: prefs }, { rows: [setting] }] = await Promise.all([
    db.query(`SELECT category,push,email,in_app FROM oweg_notification_preference WHERE recipient_type=$1 AND recipient_id=$2`, [type, id]),
    db.query(`SELECT quiet_start,quiet_end FROM oweg_notification_setting WHERE recipient_type=$1 AND recipient_id=$2`, [type, id]),
  ])
  const byCategory = new Map(prefs.map((row) => [row.category, row]))
  const categories = Object.entries(CATEGORIES)
    .filter(([, def]) => def.recipient === type)
    .map(([key, def]) => {
      const row = byCategory.get(key)
      return { key, label: def.label, description: def.description, transactional: def.transactional,
        push: row?.push ?? true, email: row?.email ?? true, in_app: def.transactional ? true : row?.in_app ?? true }
    })
  return {
    categories,
    quiet_hours: { start: setting?.quiet_start ?? DEFAULT_QUIET_START_IST, end: setting?.quiet_end ?? DEFAULT_QUIET_END_IST, custom: Boolean(setting) },
  }
}

export async function setPreference(type: RecipientType, id: string, category: string,
  values: { push?: boolean; email?: boolean; in_app?: boolean }, db: Db = getSharedDbPool()) {
  const def = (CATEGORIES as Record<string, { recipient: RecipientType }>)[category]
  if (!def || def.recipient !== type) throw new Error("unknown_category")
  await db.query(
    `INSERT INTO oweg_notification_preference(recipient_type,recipient_id,category,push,email,in_app)
     VALUES($1,$2,$3,COALESCE($4,true),COALESCE($5,true),COALESCE($6,true))
     ON CONFLICT(recipient_type,recipient_id,category) DO UPDATE SET
       push=COALESCE($4,oweg_notification_preference.push), email=COALESCE($5,oweg_notification_preference.email),
       in_app=COALESCE($6,oweg_notification_preference.in_app), updated_at=now()`,
    [type, id, category, values.push ?? null, values.email ?? null, values.in_app ?? null]
  )
}

export async function setQuietHours(type: RecipientType, id: string, start: number | null, end: number | null, db: Db = getSharedDbPool()) {
  if (start === null || end === null) {
    await db.query(`DELETE FROM oweg_notification_setting WHERE recipient_type=$1 AND recipient_id=$2`, [type, id])
    return
  }
  await db.query(
    `INSERT INTO oweg_notification_setting(recipient_type,recipient_id,quiet_start,quiet_end) VALUES($1,$2,$3,$4)
     ON CONFLICT(recipient_type,recipient_id) DO UPDATE SET quiet_start=$3,quiet_end=$4,updated_at=now()`,
    [type, id, start, end]
  )
}
