import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleAction, handleList } from "../../../lib/notifications/http"
import { requireVendorAuth } from "../_lib/guards"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = await requireVendorAuth(req)
  if (!id) return res.status(401).json({ error: "Unauthorized" })
  return handleList("vendor", id, req.query as Record<string, unknown>, res)
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = await requireVendorAuth(req)
  if (!id) return res.status(401).json({ error: "Unauthorized" })
  return handleAction("vendor", id, req.body, res)
}
