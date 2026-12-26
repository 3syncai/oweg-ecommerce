import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { timingSafeEqual } from "node:crypto"
import { metrics } from "../../lib/metrics"

/**
 * GET /metrics: Prometheus scrape endpoint.
 * Disabled (404) unless METRICS_TOKEN is set; requires
 * `Authorization: Bearer <METRICS_TOKEN>`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const token = (process.env.METRICS_TOKEN || "").trim()
  if (!token) {
    res.status(404).json({ message: "Not found" })
    return
  }

  const header = String(req.headers.authorization || "")
  const supplied = header.startsWith("Bearer ") ? header.slice(7).trim() : ""
  const a = Buffer.from(supplied)
  const b = Buffer.from(token)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    res.status(401).json({ message: "Unauthorized" })
    return
  }

  res.setHeader("Content-Type", metrics.register.contentType)
  res.setHeader("Cache-Control", "no-store")
  res.status(200).send(await metrics.register.metrics())
}
