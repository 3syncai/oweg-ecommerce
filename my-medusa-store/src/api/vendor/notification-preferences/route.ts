import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleGetPreferences, handleSetPreferences } from "../../../lib/notifications/http"
import { requireVendorAuth } from "../_lib/guards"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = await requireVendorAuth(req)
  if (!id) return res.status(401).json({ error: "Unauthorized" })
  return handleGetPreferences("vendor", id, res)
}

export async function PUT(req: MedusaRequest, res: MedusaResponse) {
  const id = await requireVendorAuth(req)
  if (!id) return res.status(401).json({ error: "Unauthorized" })
  return handleSetPreferences("vendor", id, req.body, res)
}
