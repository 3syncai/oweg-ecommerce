import type { MedusaContainer } from "@medusajs/framework"
import { getSharedDbPool } from "../lib/db-pool"
import { runNotificationSweeps } from "../lib/notifications/sweeps"

const LOCK_KEY = 74638296

export default async function notificationSweeps(container: MedusaContainer) {
  const logger = container.resolve("logger") as { warn: (m: string) => void }
  const client = await getSharedDbPool().connect()
  try {
    const lock = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [LOCK_KEY])
    if (!lock.rows[0].locked) return
    try {
      await runNotificationSweeps(getSharedDbPool())
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined)
    }
  } catch {
    logger.warn("[notifications] sweeps failed; check database configuration")
  } finally {
    client.release()
  }
}

export const config = { name: "notification-sweeps", schedule: "*/5 * * * *" }
