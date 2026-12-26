import { createHash, randomUUID } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import type { ProductFilters } from "./filters"

export const productKind = "product-catalogue-v1"
export const jobMessage = "The export could not be completed. Please try again."
export class ExportUnavailable extends Error {}
export class ExportLimit extends Error {
  constructor(readonly retryAfter: number) {
    super("Too many export requests. Please try again shortly.")
  }
}

export type ExportJob = {
  id: string
  kind: string
  filters: ProductFilters
  state: "queued" | "running" | "ready" | "failed"
  attempts: number
  snapshot_at: Date | null
  completed_at: Date | null
  row_count: number | null
  missing_images: number | null
  error_message: string | null
  object_key: string | null
}

// Snapshot visibility also catches transactions which started before the report
// but committed after it. The time bound keeps the change lookup small.
const reusable = `j.state = 'ready' AND j.completed_at > now() - interval '5 minutes'
  AND NOT EXISTS (
    SELECT 1 FROM oweg_catalog_changes c
    WHERE c.changed_at > now() - interval '1 day'
      AND NOT txid_visible_in_snapshot(c.writer, j.snapshot_id::txid_snapshot)
  )
  AND NOT EXISTS (
    SELECT 1 FROM price_list p WHERE p.deleted_at IS NULL AND p.status = 'active'
      AND (p.starts_at BETWEEN j.snapshot_at AND now() OR p.ends_at BETWEEN j.snapshot_at AND now())
  )`

export async function requestExport(pool: Pool, actor: string, filters: ProductFilters) {
  const key = createHash("sha256").update(JSON.stringify(filters)).digest("hex")
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    await client.query("SET LOCAL lock_timeout = '2s'")
    // Serialize admission only. No image or workbook work under this lock.
    await client.query("SELECT pg_advisory_xact_lock(74231, 1)")
    const { rows: [existing] } = await client.query<ExportJob>(`
      SELECT j.* FROM oweg_export_jobs j
      WHERE kind = $1 AND scope_key = $2 AND (state IN ('queued','running') OR (${reusable}))
      ORDER BY created_at DESC LIMIT 1`, [productKind, key])
    if (existing) {
      if (existing.state !== "ready") await checkWorker(client)
      await client.query(`INSERT INTO oweg_export_requests(job_id, actor_id) VALUES ($1,$2)
        ON CONFLICT DO NOTHING`, [existing.id, actor])
      await client.query("COMMIT")
      return existing
    }
    await checkWorker(client)
    const { rows: [usage] } = await client.query(`
      SELECT count(*)::int AS requests,
        COALESCE(ceil(extract(epoch FROM min(requested_at) + interval '10 minutes' - now())), 0) AS retry
      FROM oweg_export_requests WHERE actor_id = $1 AND requested_at > now() - interval '10 minutes'`, [actor])
    if (usage.requests >= 3) throw new ExportLimit(Math.max(1, Number(usage.retry)))
    const { rows: [capacity] } = await client.query(`SELECT count(*)::int AS total
      FROM oweg_export_jobs WHERE kind = $1 AND state IN ('queued','running')`, [productKind])
    if (capacity.total >= 20) throw new ExportLimit(30)
    const { rows: [job] } = await client.query<ExportJob>(`
      INSERT INTO oweg_export_jobs(id,kind,scope_key,filters,state)
      VALUES ($1,$2,$3,$4,'queued') RETURNING *`, [randomUUID(), productKind, key, filters])
    await client.query("INSERT INTO oweg_export_requests(job_id,actor_id) VALUES ($1,$2)", [job.id, actor])
    await client.query("COMMIT")
    return job
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}

async function checkWorker(client: PoolClient) {
  const { rowCount } = await client.query(`SELECT 1 FROM oweg_export_workers
    WHERE kind=$1 AND last_seen > now() - interval '45 seconds'`, [productKind])
  if (!rowCount) throw new ExportUnavailable("Export worker unavailable")
}

export async function findExport(pool: Pool, actor: string, id?: string) {
  const { rows } = await pool.query<ExportJob & { worker_online: boolean }>(`
    SELECT j.*, w.last_seen > now() - interval '45 seconds' AS worker_online
    FROM oweg_export_jobs j JOIN oweg_export_requests r ON r.job_id = j.id
    LEFT JOIN oweg_export_workers w ON w.kind = j.kind
    WHERE r.actor_id = $1 AND j.kind = $2 AND ($3::uuid IS NULL OR j.id = $3)
      AND j.created_at > now() - interval '24 hours'
    ORDER BY r.requested_at DESC LIMIT 1`, [actor, productKind, id ?? null])
  const job = rows[0]
  if (job && (job.state === "queued" || job.state === "running") && !job.worker_online) {
    throw new ExportUnavailable("Export worker unavailable")
  }
  return job ?? null
}

export function publicJob(job: ExportJob) {
  return {
    id: job.id, state: job.state, rows: job.row_count, missingImages: job.missing_images,
    snapshotAt: job.snapshot_at, message: job.error_message,
  }
}
