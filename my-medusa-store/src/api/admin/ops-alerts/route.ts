import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { requireSuperadmin } from "../../../lib/admin-access/repository"
import { handleAction, handleList } from "../../../lib/notifications/http"
import { ADMIN_OPS_RECIPIENT } from "../../../lib/notifications/sweeps"

// Shared operations inbox. Superadmin only, like Payment Health.
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  await requireSuperadmin(req.auth_context.actor_id)
  return handleList("admin", ADMIN_OPS_RECIPIENT, req.query as Record<string, unknown>, res)
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  await requireSuperadmin(req.auth_context.actor_id)
  return handleAction("admin", ADMIN_OPS_RECIPIENT, req.body, res)
}
