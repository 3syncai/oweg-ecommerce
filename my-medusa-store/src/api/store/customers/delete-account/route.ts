import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { getSharedDbPool } from "../../../../lib/db-pool"

/**
 * Self-service account deletion (Google Play / DPDP requirement).
 *
 * The customer row is anonymised and soft-deleted, not hard-deleted, so existing
 * orders, invoices and payment records (which we must keep by law) stay valid.
 * Personal data, addresses, login identities, wishlist, notifications and push
 * devices are removed.
 */

const CONFIRM_WORD = "confirmdeletion"
// Orders younger than this that are neither delivered nor cancelled block deletion.
const OPEN_ORDER_WINDOW_DAYS = 45

const actorId = (req: MedusaRequest) =>
  (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id

function isMissingRelation(error: unknown) {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "42P01"
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  const customerId = actorId(req)
  if (!customerId) return res.status(401).json({ error: "Please sign in to delete your account." })

  const body = (req.body ?? {}) as { confirm?: unknown }
  if (typeof body.confirm !== "string" || body.confirm.trim().toLowerCase() !== CONFIRM_WORD) {
    return res.status(400).json({ error: `Type "${CONFIRM_WORD}" to confirm account deletion.` })
  }

  const pool = getSharedDbPool()

  const found = await pool.query("SELECT id FROM customer WHERE id = $1 AND deleted_at IS NULL", [customerId])
  if (!found.rowCount) return res.status(404).json({ error: "Account not found or already deleted." })

  // Guard 1: orders still being fulfilled.
  try {
    const open = await pool.query(
      `SELECT count(*)::int AS n FROM "order" o
       WHERE o.customer_id = $1
         AND o.status NOT IN ('canceled', 'archived', 'completed', 'draft')
         AND o.created_at > now() - ($2::int * interval '1 day')
         AND NOT EXISTS (
           SELECT 1 FROM order_fulfillment ofl
           JOIN fulfillment f ON f.id = ofl.fulfillment_id
           WHERE ofl.order_id = o.id AND f.delivered_at IS NOT NULL AND f.canceled_at IS NULL
         )`,
      [customerId, OPEN_ORDER_WINDOW_DAYS]
    )
    if (open.rows[0]?.n > 0) {
      return res.status(409).json({
        code: "OPEN_ORDERS",
        error:
          "You have orders that are still in progress. Please wait until they are delivered or cancelled, or contact support at owegonline@oweg.in.",
      })
    }
  } catch (error) {
    console.error("[delete-account] open-order check failed", error)
    return res.status(500).json({ error: "We couldn't verify your orders. Please try again or contact support." })
  }

  // Guard 2: unspent wallet money must be settled by support first.
  try {
    const wallet = await pool.query("SELECT actual_balance FROM wallet_account WHERE customer_id = $1", [customerId])
    if (Number(wallet.rows[0]?.actual_balance ?? 0) > 0) {
      return res.status(409).json({
        code: "WALLET_BALANCE",
        error:
          "Your wallet still has a balance. Please contact support at owegonline@oweg.in so we can settle it before deleting your account.",
      })
    }
  } catch (error) {
    if (!isMissingRelation(error)) {
      console.error("[delete-account] wallet check failed", error)
      return res.status(500).json({ error: "We couldn't verify your wallet. Please try again or contact support." })
    }
  }

  // Login identities to remove (emailpass etc. linked to this customer).
  let identityIds: string[] = []
  try {
    const identities = await pool.query("SELECT id FROM auth_identity WHERE app_metadata->>'customer_id' = $1", [customerId])
    identityIds = identities.rows.map((row: { id: string }) => row.id)
  } catch (error) {
    console.error("[delete-account] identity lookup failed", error)
    return res.status(500).json({ error: "Unable to delete your account right now. Please try again." })
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const anonymisedEmail = `deleted-${customerId}@deleted.oweg.in`
    await client.query(
      `UPDATE customer
         SET email = $2, first_name = NULL, last_name = NULL, phone = NULL, company_name = NULL,
             has_account = false, metadata = '{}'::jsonb, deleted_at = now(), updated_at = now()
       WHERE id = $1 AND deleted_at IS NULL`,
      [customerId, anonymisedEmail]
    )
    await client.query("DELETE FROM customer_address WHERE customer_id = $1", [customerId])

    const cleanups: Array<[string, string]> = [
      ["DELETE FROM oweg_notification WHERE recipient_type = 'customer' AND recipient_id = $1", "notifications"],
      ["DELETE FROM oweg_notification_preference WHERE recipient_type = 'customer' AND recipient_id = $1", "preferences"],
      ["DELETE FROM oweg_notification_setting WHERE recipient_type = 'customer' AND recipient_id = $1", "settings"],
      ["DELETE FROM oweg_product_alert WHERE customer_id = $1", "alerts"],
      // Push devices: keep the row (delivery receipts reference it) but make it unusable and blank the keys.
      [
        `UPDATE oweg_push_subscription
            SET active = false, endpoint = 'deleted:' || id::text, p256dh = '', auth = '', updated_at = now()
          WHERE customer_id = $1`,
        "push devices",
      ],
    ]
    for (const [sql, label] of cleanups) {
      await client.query("SAVEPOINT cleanup")
      try {
        await client.query(sql, [customerId])
        await client.query("RELEASE SAVEPOINT cleanup")
      } catch (error) {
        if (!isMissingRelation(error)) throw error
        await client.query("ROLLBACK TO SAVEPOINT cleanup")
        console.warn(`[delete-account] skipped ${label}: table not installed`)
      }
    }
    await client.query("COMMIT")
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    console.error("[delete-account] transaction failed", error)
    return res.status(500).json({ error: "Unable to delete your account right now. Please try again." })
  } finally {
    client.release()
  }

  // Remove login identities so the email/phone can be used again and nobody can sign in.
  if (identityIds.length) {
    try {
      await req.scope.resolve(Modules.AUTH).deleteAuthIdentities(identityIds)
    } catch (error) {
      console.error("[delete-account] auth identity removal failed; customer already anonymised", customerId, error)
    }
  }

  return res.status(200).json({ success: true })
}
