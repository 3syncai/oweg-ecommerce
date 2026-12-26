import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleUnread } from "../../../../lib/notifications/http"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id
  if (!id) return res.status(401).json({ error: "Please sign in." })
  return handleUnread("customer", id, res)
}
