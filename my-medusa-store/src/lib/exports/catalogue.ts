import type { Pool } from "pg"
import { normalizeCatalogSku, publicVariantSku } from "../catalog-identity"
import type { ProductFilters } from "./filters"

export type Offer = {
  id: string
  canonical: string
  title: string
  handle: string | null
  brand: string | null
  sku: string | null
  catalog_skus: Record<string, string> | null
  variant: string
  image: string | null
  stock: number
  managed: boolean
  backorder: boolean
  mrp: number | null
  selling: number | null
}

export type ProductRow = {
  brand: string
  title: string
  sku: string
  link: string
  image: string | null
  mrp: number | null
  price: number | null
  available: boolean
}

const links = {
  category_id: ["product_category_product", "product_category_id"],
  sales_channel_id: ["product_sales_channel", "sales_channel_id"],
  tag_id: ["product_tags", "product_tag_id"],
} as const

export function catalogueQuery(filters: ProductFilters) {
  const values: unknown[] = [process.env.OWEG_SPECIAL_PRICE_LIST_ID || "pl_1765232034558"]
  const where = ["p.deleted_at IS NULL", "p.status = 'published'", "p.is_giftcard IS NOT TRUE",
    "COALESCE(p.metadata->>'approval_status', 'approved') = 'approved'",
    "(p.metadata->>'vendor_id' IS NULL OR seller.is_approved IS TRUE)"]
  const bind = (value: unknown) => "$" + values.push(value)
  for (const key of ["id", "type_id", "collection_id", "status"] as const) {
    if (filters[key]) where.push(`p.${key} = ANY(${bind(filters[key])}::text[])`)
  }
  for (const key of Object.keys(links) as (keyof typeof links)[]) {
    if (!filters[key]) continue
    const [table, field] = links[key]
    const active = key === "sales_channel_id" ? "AND link.deleted_at IS NULL" : ""
    where.push(`EXISTS (SELECT 1 FROM ${table} link WHERE link.product_id = p.id
      AND link.${field} = ANY(${bind(filters[key])}::text[]) ${active})`)
  }
  for (const key of ["created_at", "updated_at"] as const) {
    const range = filters[key]
    if (!range) continue
    for (const [operator, symbol] of [["$gte", ">="], ["$gt", ">"], ["$lte", "<="], ["$lt", "<"]] as const) {
      if (range[operator]) where.push(`p.${key} ${symbol} ${bind(range[operator])}::timestamptz`)
    }
  }
  if (filters.q) {
    const term = bind("%" + filters.q.replace(/[\\%_]/g, "\\$&") + "%")
    where.push(`(p.title ILIKE ${term} OR p.handle ILIKE ${term} OR EXISTS (
      SELECT 1 FROM product_variant search WHERE search.product_id = p.id AND search.deleted_at IS NULL
        AND (search.sku ILIKE ${term} OR search.title ILIKE ${term}
          OR p.metadata->'catalog_skus'->>search.sku ILIKE ${term})))`)
  }
  const sql = `
    SELECT p.id, COALESCE(NULLIF(p.metadata->>'catalog_product_id',''),p.id) AS canonical,
      p.title, p.handle, p.metadata->'catalog_skus' AS catalog_skus,
      COALESCE(NULLIF(trim(p.metadata->>'brand'),''), NULLIF(trim(p.metadata->>'Brand'),''),
        NULLIF(trim(p.metadata->>'brand_name'),''), NULLIF(trim(p.metadata->>'BrandName'),''),
        NULLIF(trim(p.metadata->>'manufacturer'),''), NULLIF(trim(p.metadata->>'maker'),''), c.title) AS brand,
      v.id AS variant, v.sku, v.manage_inventory AS managed, v.allow_backorder AS backorder,
      COALESCE(NULLIF(v.thumbnail,''), NULLIF(p.thumbnail,''), (
        SELECT url FROM image WHERE product_id = p.id AND deleted_at IS NULL ORDER BY rank,id LIMIT 1
      )) AS image,
      COALESCE(stock.quantity,0)::float8 AS stock, amounts.mrp::float8, amounts.selling::float8
    FROM product p
    JOIN product_variant v ON v.product_id = p.id AND v.deleted_at IS NULL
    LEFT JOIN product_collection c ON c.id = p.collection_id AND c.deleted_at IS NULL
    LEFT JOIN vendor seller ON seller.id = p.metadata->>'vendor_id' AND seller.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT SUM(GREATEST(il.stocked_quantity - il.reserved_quantity,0) / GREATEST(pv.required_quantity,1)) AS quantity
      FROM product_variant_inventory_item pv
      JOIN inventory_level il ON il.inventory_item_id = pv.inventory_item_id AND il.deleted_at IS NULL
      JOIN stock_location sl ON sl.id = il.location_id AND sl.deleted_at IS NULL AND sl.name = 'Default Warehouse'
      WHERE pv.variant_id = v.id AND pv.deleted_at IS NULL
    ) stock ON true
    LEFT JOIN LATERAL (
      SELECT MIN(pr.amount) FILTER (WHERE pr.price_list_id IS NULL) AS mrp, MIN(pr.amount) AS selling
      FROM product_variant_price_set pv
      JOIN price pr ON pr.price_set_id = pv.price_set_id AND pr.deleted_at IS NULL
      LEFT JOIN price_list pl ON pl.id = pr.price_list_id
      WHERE pv.variant_id = v.id AND pv.deleted_at IS NULL AND pr.currency_code = 'inr'
        AND pr.amount > 0 AND COALESCE(pr.rules_count,0) = 0
        AND pr.min_quantity IS NULL AND pr.max_quantity IS NULL
        AND (pr.price_list_id IS NULL OR (pl.deleted_at IS NULL AND pl.status = 'active'
          AND (COALESCE(pl.rules_count,0) = 0 OR pl.id = $1)
          AND (pl.starts_at IS NULL OR pl.starts_at <= now())
          AND (pl.ends_at IS NULL OR pl.ends_at > now())))
    ) amounts ON true
    WHERE ${where.join(" AND ")}
    ORDER BY canonical, p.id, v.id`
  return { sql, values }
}

export function catalogueRows(offers: Offer[], site: string): ProductRow[] {
  const groups = new Map<string, Offer[]>()
  for (const offer of offers) {
    const group = groups.get(offer.canonical) ?? []
    group.push(offer)
    groups.set(offer.canonical, group)
  }
  const result: ProductRow[] = []
  for (const group of groups.values()) {
    const bySku = new Map<string, Offer[]>()
    for (const offer of group) {
      const sku = publicVariantSku({ metadata: { catalog_skus: offer.catalog_skus } }, offer).trim()
      const key = normalizeCatalogSku(sku) || offer.variant
      const variants = bySku.get(key) ?? []
      variants.push(offer)
      bySku.set(key, variants)
    }
    const available = (o: Offer) => !o.managed || o.stock >= 1
    for (const variants of bySku.values()) {
      const best = variants.sort((a, b) =>
        Number(available(b)) - Number(available(a)) ||
        (a.selling ?? Infinity) - (b.selling ?? Infinity) || b.stock - a.stock ||
        a.variant.localeCompare(b.variant))[0]
      const sku = publicVariantSku({ metadata: { catalog_skus: best.catalog_skus } }, best).trim()
      const link = new URL("/productDetail/" + encodeURIComponent(best.handle || best.id), site)
      if (bySku.size > 1) link.searchParams.set("offer", best.variant)
      const brand = best.brand?.trim() || best.title.trim().split(/\s+/)[0].replace(/[^A-Za-z0-9&]/g, "") || "Unbranded"
      result.push({
        brand: /^rashmiz$/i.test(brand) ? "Rashmiz" : brand[0].toUpperCase() + brand.slice(1),
        title: best.title.trim(), sku: sku || "Missing", link: link.href, image: best.image,
        price: best.selling, mrp: best.mrp ?? best.selling, available: available(best),
      })
    }
  }
  return result.sort((a,b) => a.brand.localeCompare(b.brand) || a.title.localeCompare(b.title) ||
    a.sku.localeCompare(b.sku, "en", { numeric: true }))
}

export async function readCatalogue(pool: Pool, filters: ProductFilters) {
  const client = await pool.connect()
  const offers: Offer[] = []
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
    await client.query("SET LOCAL statement_timeout = '20s'")
    const { rows: [snapshot] } = await client.query<{ at: Date; id: string }>(
      "SELECT now() AS at, txid_current_snapshot()::text AS id")
    const { sql, values } = catalogueQuery(filters)
    await client.query("DECLARE catalogue NO SCROLL CURSOR FOR " + sql, values)
    for (;;) {
      const { rows } = await client.query<Offer>("FETCH FORWARD 250 FROM catalogue")
      offers.push(...rows)
      if (offers.length > 10000) throw new Error("Catalogue exceeds export size limit")
      if (rows.length < 250) break
    }
    await client.query("COMMIT")
    const site = new URL(process.env.OWEG_EXPORT_SITE_URL || "https://oweg.in")
    if (site.protocol !== "https:" || site.username || site.password) throw new Error("Invalid export site URL")
    return { snapshot, rows: catalogueRows(offers, site.origin) }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}
