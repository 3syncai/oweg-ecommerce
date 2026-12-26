import { z } from "zod"

const ids = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)).max(100)
const dateFilter = z.object({
  $gte: z.string().datetime({ offset: true }).optional(),
  $gt: z.string().datetime({ offset: true }).optional(),
  $lte: z.string().datetime({ offset: true }).optional(),
  $lt: z.string().datetime({ offset: true }).optional(),
}).strict()

const schema = z.object({
  q: z.string().trim().max(120).optional(),
  category_id: ids.optional(),
  collection_id: ids.optional(),
  type_id: ids.optional(),
  tag_id: ids.optional(),
  sales_channel_id: ids.optional(),
  id: ids.optional(),
  status: z.array(z.enum(["draft", "published", "proposed", "rejected"])).max(4).optional(),
  created_at: dateFilter.optional(),
  updated_at: dateFilter.optional(),
}).strict()

export type ProductFilters = z.infer<typeof schema>

export function parseProductFilters(input: unknown): ProductFilters {
  const filters = schema.parse(input)
  const normalized: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(filters)) {
    if (Array.isArray(value)) {
      if (value.length) normalized[key] = [...new Set(value)].sort()
    } else if (typeof value === "object" && value) {
      if (Object.keys(value).length) normalized[key] = Object.fromEntries(Object.entries(value).sort())
    } else if (value) normalized[key] = value
  }
  return normalized
}
