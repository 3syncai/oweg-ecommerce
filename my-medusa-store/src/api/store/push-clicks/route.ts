import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from 'zod'
import { getSharedDbPool } from '../../../lib/db-pool'
// An unguessable receipt capability, not a customer/session identifier.
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = z.object({ token: z.string().uuid() }).strict().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid receipt.' })
  const pool = getSharedDbPool()
  // Campaign deliveries and event-driven notification deliveries share one receipt endpoint.
  const campaign = await pool.query(`UPDATE oweg_push_delivery SET clicked_at=now() WHERE click_token=$1 AND clicked_at IS NULL AND status IN ('accepted','sending')`, [parsed.data.token])
  if (!campaign.rowCount) {
    await pool.query(`WITH hit AS (
        UPDATE oweg_notification_delivery SET clicked_at=now() WHERE click_token=$1 AND clicked_at IS NULL AND status IN ('accepted','sending')
        RETURNING notification_id
      ) UPDATE oweg_notification n SET read_at=COALESCE(n.read_at,now()) FROM hit WHERE n.id=hit.notification_id`, [parsed.data.token])
  }
  res.setHeader('Cache-Control', 'no-store')
  return res.status(204).end()
}
