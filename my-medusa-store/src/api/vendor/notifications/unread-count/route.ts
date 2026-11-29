import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleUnread } from "../../../../lib/notifications/http"
import { requireVendorAuth } from "../../_lib/guards"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = await requireVendorAuth(req)
  if (!id) return res.status(401).json({ error: "Unauthorized" })
  return handleUnread("vendor", id, res)
}
