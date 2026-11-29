import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { getSharedDbPool } from "../../../lib/db-pool"

const actor = (req: MedusaRequest) => (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id
const body = z.object({
  variant_id: z.string().regex(/^variant_[A-Za-z0-9]+$/),
  kind: z.enum(["back_in_stock", "price_drop"]),
  target_price: z.number().positive().max(10_000_000).optional(),
}).strict()

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  const customer = actor(req)
  if (!customer) return res.status(401).json({ error: "Please sign in." })
  const variant = typeof req.query.variant_id === "string" ? req.query.variant_id : null
  const { rows } = await getSharedDbPool().query(
    `SELECT variant_id,kind,target_price FROM oweg_product_alert WHERE customer_id=$1 AND active AND ($2::text IS NULL OR variant_id=$2) LIMIT 100`,
    [customer, variant]
  )
  return res.json({ alerts: rows })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const customer = actor(req)
  if (!customer) return res.status(401).json({ error: "Please sign in." })
  const parsed = body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: "Invalid request." })
  const { variant_id, kind, target_price } = parsed.data
  const pool = getSharedDbPool()
  const { rows: [variant] } = await pool.query(
    `SELECT pv.product_id,(SELECT MIN(pr.amount) FROM product_variant_price_set l JOIN price pr ON pr.price_set_id=l.price_set_id AND pr.deleted_at IS NULL AND pr.currency_code='inr'
       WHERE l.variant_id=pv.id AND l.deleted_at IS NULL) AS price FROM product_variant pv WHERE pv.id=$1 AND pv.deleted_at IS NULL`,
    [variant_id]
  )
  if (!variant) return res.status(404).json({ error: "Product not found." })
  await pool.query(
    `INSERT INTO oweg_product_alert(id,customer_id,variant_id,product_id,kind,target_price,baseline_price) VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(customer_id,variant_id,kind) DO UPDATE SET active=true,target_price=EXCLUDED.target_price,baseline_price=EXCLUDED.baseline_price,notified_at=NULL`,
    [randomUUID(), customer, variant_id, variant.product_id, kind, target_price ?? null, variant.price]
  )
  return res.json({ active: true })
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const customer = actor(req)
  if (!customer) return res.status(401).json({ error: "Please sign in." })
  const parsed = body.pick({ variant_id: true, kind: true }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: "Invalid request." })
  await getSharedDbPool().query(`UPDATE oweg_product_alert SET active=false WHERE customer_id=$1 AND variant_id=$2 AND kind=$3`, [customer, parsed.data.variant_id, parsed.data.kind])
  return res.json({ active: false })
}
