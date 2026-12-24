import { Modules } from "@medusajs/framework/utils"
import { notifyRecentVendorsOfNewOrders } from "../lib/notify-vendors-of-new-order"

export default async function sendVendorNewOrderEmails(container: any) {
  const logger = container.resolve("logger")
  try {
    await notifyRecentVendorsOfNewOrders(container.resolve(Modules.ORDER))
  } catch (error: any) {
    logger.warn(`[vendor-new-order-email] recovery job failed: ${error?.message || error}`)
  }
}

export const config = { name: "send-vendor-new-order-emails", schedule: "* * * * *" }
