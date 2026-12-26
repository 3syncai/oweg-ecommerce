import type { MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import type { RecipientType } from "./catalog"
import { CATEGORIES } from "./catalog"
import { archive, getPreferences, listInbox, markRead, setPreference, setQuietHours, unreadCount } from "./service"

const idList = z.union([z.literal("all"), z.array(z.string().uuid()).min(1).max(100)])
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), ids: idList }).strict(),
  z.object({ action: z.literal("archive"), ids: idList }).strict(),
])

const preferenceSchema = z.object({
  category: z.string().optional(),
  push: z.boolean().optional(),
  email: z.boolean().optional(),
  in_app: z.boolean().optional(),
  quiet_hours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(0).max(23) }).nullable().optional(),
}).strict()

function noStore(res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
}

export async function handleList(type: RecipientType, id: string, query: Record<string, unknown>, res: MedusaResponse) {
  noStore(res)
  const offset = Number(query.offset ?? 0)
  const limit = Number(query.limit ?? 20)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || !Number.isSafeInteger(limit)) {
    return res.status(400).json({ error: "Invalid page." })
  }
  const category = typeof query.category === "string" && query.category in CATEGORIES ? query.category : undefined
  const [page, unread] = await Promise.all([
    listInbox(type, id, { offset, limit, unreadOnly: query.unread === "true", category }),
    unreadCount(type, id),
  ])
  return res.json({ ...page, unread_count: unread })
}

export async function handleUnread(type: RecipientType, id: string, res: MedusaResponse) {
  noStore(res)
  return res.json({ unread_count: await unreadCount(type, id) })
}

export async function handleAction(type: RecipientType, id: string, body: unknown, res: MedusaResponse) {
  noStore(res)
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) return res.status(400).json({ error: "Invalid request." })
  if (parsed.data.action === "read") await markRead(type, id, parsed.data.ids)
  else await archive(type, id, parsed.data.ids)
  return res.json({ unread_count: await unreadCount(type, id) })
}

export async function handleGetPreferences(type: RecipientType, id: string, res: MedusaResponse) {
  noStore(res)
  return res.json(await getPreferences(type, id))
}

export async function handleSetPreferences(type: RecipientType, id: string, body: unknown, res: MedusaResponse) {
  noStore(res)
  const parsed = preferenceSchema.safeParse(body)
  if (!parsed.success) return res.status(400).json({ error: "Invalid request." })
  const { category, quiet_hours, ...channels } = parsed.data
  try {
    if (category) await setPreference(type, id, category, channels)
    if (quiet_hours !== undefined) await setQuietHours(type, id, quiet_hours?.start ?? null, quiet_hours?.end ?? null)
  } catch (error) {
    if ((error as Error).message === "unknown_category") return res.status(400).json({ error: "Unknown category." })
    throw error
  }
  return res.json(await getPreferences(type, id))
}
