import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getExportPool } from "../../../lib/exports/pool"
import { ExportLimit, ExportUnavailable, findExport, publicJob, requestExport } from "../../../lib/exports/queue"
import { parseProductFilters } from "../../../lib/exports/filters"
import { storageConfigured } from "../../../lib/exports/storage"
import { checkRateLimit } from "../../../lib/simple-rate-limit"

export function exportActor(req: AuthenticatedMedusaRequest, res: MedusaResponse, action: "request" | "status" | "download") {
  res.set("Cache-Control", "private, no-store")
  const actor = req.auth_context?.actor_id
  if (!actor || req.auth_context.actor_type !== "user" || res.locals.owegAdminAccess?.user_id !== actor) {
    res.status(403).json({ message: "Product catalogue access required." })
    return null
  }
  const limit = checkRateLimit({ key: `export:${action}:${actor}`, limit: action === "status" ? 60 : 15 })
  if (!limit.allowed) {
    res.set("Retry-After", String(limit.retryAfterSec)).status(429).json({ message: "Please try again shortly." })
    return null
  }
  return actor
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = exportActor(req, res, "request")
  if (!actor) return
  if (!storageConfigured()) return res.status(503).json({ message: "Product Excel export is not configured." })
  let filters
  try {
    filters = parseProductFilters(req.body)
  } catch {
    return res.status(400).json({ message: "Check the product filters before exporting." })
  }
  try {
    const job = await requestExport(getExportPool(), actor, filters)
    return res.status(job.state === "ready" ? 200 : 202).json(publicJob(job))
  } catch (error) {
    if (error instanceof ExportLimit) return res.set("Retry-After", String(error.retryAfter)).status(429)
      .json({ message: error.message, retryAfter: error.retryAfter })
    return res.status(503).json({ message: error instanceof ExportUnavailable
      ? "Export worker is offline. Please try again later." : "Export service is unavailable. Please retry." })
  }
}

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = exportActor(req, res, "status")
  if (!actor) return
  if (!storageConfigured()) return res.json(null)
  try {
    const job = await findExport(getExportPool(), actor)
    return res.json(job ? publicJob(job) : null)
  } catch {
    return res.status(503).json({ message: "Export service is unavailable. Please retry." })
  }
}
