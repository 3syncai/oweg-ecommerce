import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleAction, handleList } from "../../../lib/notifications/http"

const actor = (req: MedusaRequest) => (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = actor(req)
  if (!id) return res.status(401).json({ error: "Please sign in." })
  return handleList("customer", id, req.query as Record<string, unknown>, res)
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = actor(req)
  if (!id) return res.status(401).json({ error: "Please sign in." })
  return handleAction("customer", id, req.body, res)
}
