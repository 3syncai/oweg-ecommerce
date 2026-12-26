import type { MedusaContainer } from "@medusajs/framework"
import { cleanupNotifications, dispatchNotificationBatch } from "../lib/notifications/dispatcher"

let nextCleanup = 0

export default async function dispatchNotifications(container: MedusaContainer) {
  const logger = container.resolve("logger") as { warn: (m: string) => void }
  try {
    // A few quick passes per minute so queued items don't wait a full cron interval.
    for (let pass = 0; pass < 6; pass++) {
      const result = await dispatchNotificationBatch()
      if ("disabled" in result || !result.processed) break
    }
    if (Date.now() >= nextCleanup) {
      const cleaned = await cleanupNotifications()
      if (!("skipped" in cleaned)) nextCleanup = Date.now() + 6 * 3600_000
    }
  } catch {
    logger.warn("[notifications] dispatch failed; check database and provider configuration")
  }
}

export const config = { name: "dispatch-notifications", schedule: "* * * * *" }
