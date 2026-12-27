import type { Pool } from "pg"
import { readCatalogue } from "./catalogue"
import { productKind, jobMessage, type ExportJob } from "./queue"
import { cleanupLocalFiles, cleanupPublicFiles, saveFile } from "./storage"
import { productThumbnails, pruneThumbnails } from "./thumbnails"
import { makeWorkbook } from "./workbook"

export async function runOneExport(pool: Pool) {
  const guard = await pool.connect()
  let heartbeat: NodeJS.Timeout | undefined
  let locked = false
  try {
    const { rows: [lock] } = await guard.query("SELECT pg_try_advisory_lock(74231, 2) AS locked")
    locked = lock.locked
    if (!locked) return false
    const ping = () => guard.query(`INSERT INTO oweg_export_workers(kind,last_seen) VALUES ($1,now())
      ON CONFLICT (kind) DO UPDATE SET last_seen=now()`, [productKind])
    await guard.query(`INSERT INTO oweg_export_workers(kind,last_seen) VALUES ($1,now())
      ON CONFLICT (kind) DO UPDATE SET last_seen=now()
      WHERE oweg_export_workers.last_seen < now() - interval '15 seconds'`, [productKind])
    // Only a worker holding the lane lock can recover a previous worker's job.
    const { rows: [job] } = await guard.query<ExportJob>(`
      UPDATE oweg_export_jobs SET state='running', started_at=now(), attempts=attempts+1
      WHERE id = (SELECT id FROM oweg_export_jobs WHERE kind=$1 AND state IN ('running','queued')
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [productKind])
    if (!job) return false
    heartbeat = setInterval(() => void ping().catch(() => console.error("[export] heartbeat failed")), 15000)
    try {
      if (job.attempts > 3) throw new Error("Retry limit exceeded")
      const { snapshot, rows } = await readCatalogue(pool, job.filters)
      const images = await productThumbnails(rows, Date.now() + 180000)
      const { bytes, missingImages } = await makeWorkbook(rows, images, snapshot.at)
      const key = await saveFile(job.id, job.attempts, bytes, snapshot.at)
      await guard.query(`UPDATE oweg_export_jobs SET state='ready', completed_at=now(),
        snapshot_at=$3, snapshot_id=$4, object_key=$5, row_count=$6, missing_images=$7
        WHERE id=$1 AND attempts=$2 AND state='running'`,
      [job.id,job.attempts,snapshot.at,snapshot.id,key,rows.length,missingImages])
      console.info("[export] ready", job.id, rows.length, missingImages, bytes.length)
    } catch (error) {
      console.error("[export] failed", job.id, error instanceof Error ? error.name : "unknown")
      await guard.query(`UPDATE oweg_export_jobs SET state='failed',completed_at=now(), error_message=$3
        WHERE id=$1 AND attempts=$2 AND state='running'`, [job.id,job.attempts,jobMessage])
    }
    return true
  } finally {
    clearInterval(heartbeat)
    // A pooled session must never retain a lane lock after the job is finished.
    let discard = false
    if (locked) {
      try {
        await guard.query("SELECT pg_advisory_unlock(74231, 2)")
      } catch {
        discard = true
      }
    }
    guard.release(discard)
  }
}

export async function cleanupExports(pool: Pool) {
  const { rows } = await pool.query<{ id: string; attempts: number }>(`
    SELECT id, attempts FROM oweg_export_jobs WHERE kind=$1 AND completed_at < now() - interval '24 hours'
    ORDER BY completed_at LIMIT 100`, [productKind])
  for (const job of rows) {
    await cleanupPublicFiles(job.id, job.attempts)
    await pool.query("DELETE FROM oweg_export_jobs WHERE id=$1 AND kind=$2", [job.id, productKind])
  }
  await pool.query(`DELETE FROM oweg_catalog_changes WHERE changed_at < now() - interval '1 day'`)
  await cleanupLocalFiles()
  await pruneThumbnails()
}
