import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { handleGetPreferences, handleSetPreferences } from "../../../lib/notifications/http"

const actor = (req: MedusaRequest) => (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = actor(req)
  if (!id) return res.status(401).json({ error: "Please sign in." })
  return handleGetPreferences("customer", id, res)
}

export async function PUT(req: MedusaRequest, res: MedusaResponse) {
  const id = actor(req)
  if (!id) return res.status(401).json({ error: "Please sign in." })
  return handleSetPreferences("customer", id, req.body, res)
}
