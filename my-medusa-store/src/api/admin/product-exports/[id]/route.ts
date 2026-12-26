import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { getExportPool } from "../../../../lib/exports/pool"
import { findExport, publicJob } from "../../../../lib/exports/queue"
import { contentType, downloadFile, filename } from "../../../../lib/exports/storage"
import { exportActor } from "../route"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const download = req.query.download === "1"
  const actor = exportActor(req, res, download ? "download" : "status")
  if (!actor) return
  const id = z.string().uuid().safeParse(req.params.id)
  const job = id.success ? await findExport(getExportPool(), actor, id.data).catch(() => undefined) : null
  if (job === undefined) return res.status(503).json({ message: "Export service is unavailable. Please retry." })
  if (!job) return res.status(404).json({ message: "Export not found or expired." })
  if (!download) return res.json(publicJob(job))
  if (job.state !== "ready" || !job.object_key || !job.snapshot_at) {
    return res.status(409).json({ message: "The export is not ready." })
  }
  const file = await downloadFile(job.object_key)
  if (file.url) return res.json({ url: file.url })
  if (!file.stream) return res.status(503).json({ message: "The file is temporarily unavailable." })
  res.set("Content-Type", contentType)
  res.set("Content-Disposition", `attachment; filename="${filename(job.snapshot_at)}"`)
  file.stream.on("error", () => res.destroy())
  file.stream.pipe(res)
}
