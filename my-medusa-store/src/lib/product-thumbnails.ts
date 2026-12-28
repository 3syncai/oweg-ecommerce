import { createHash } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { paginateListObjectsV2, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3"
import type { PoolClient } from "pg"
import sharp from "sharp"
import { downloadPublicImage, remoteImageUrl } from "./remote-product-image"

export const prefix = "product-thumbnails/v1/"
const widths = [240, 480, 720]
const batchSize = 20

// Read the published catalogue, including uploads and imports that bypass admin events.
// Only the primary image and variant thumbnails are used by listing cards.
export async function catalogueImages(db: PoolClient): Promise<string[]> {
  const { rows } = await db.query<{ url: string }>(`
    SELECT DISTINCT trim(source.url) AS url
    FROM product p
    LEFT JOIN vendor seller ON seller.id = p.metadata->>'vendor_id' AND seller.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(trim(p.thumbnail), ''), (
        SELECT i.url FROM image i
        WHERE i.product_id = p.id AND i.deleted_at IS NULL
        ORDER BY i.rank, i.id LIMIT 1
      )) AS url
      UNION ALL
      SELECT v.thumbnail FROM product_variant v
      WHERE v.product_id = p.id AND v.deleted_at IS NULL
    ) source
    WHERE p.deleted_at IS NULL AND p.status = 'published' AND p.is_giftcard IS NOT TRUE
      AND COALESCE(p.metadata->>'approval_status', 'approved') = 'approved'
      AND (p.metadata->>'vendor_id' IS NULL OR seller.is_approved IS TRUE)
      AND source.url IS NOT NULL
    ORDER BY url
  `)
  return rows.map(row => row.url).filter(url => thumbnailId(url) !== null)
}

export function thumbnailId(source: string): string | null {
  if (source.length > 2048 || !source.startsWith("https://")) return null
  try {
    const url = remoteImageUrl(source)
    if (source.includes("?") || source.includes("#")) return null
    return createHash("sha256").update(url.href).digest("hex")
  } catch {
    return null
  }
}

export async function existingKeys(client: S3Client, bucket: string) {
  const keys = new Set<string>()
  for await (const page of paginateListObjectsV2({ client }, { Bucket: bucket, Prefix: prefix })) {
    for (const item of page.Contents ?? []) {
      if (item.Key) keys.add(item.Key)
    }
  }
  return keys
}

export function pendingImages(urls: string[], keys: Set<string>) {
  const pending = new Map<string, { url: string; widths: number[] }>()
  for (const url of urls) {
    const id = thumbnailId(url)
    if (!id || pending.has(id)) continue
    const missing = widths.filter(width => !keys.has(`${prefix}${id}/${width}.webp`))
    if (missing.length) pending.set(id, { url, widths: missing })
  }
  return pending
}

export async function renderThumbnails(bytes: Buffer, sizes: number[], save: (width: number, data: Buffer) => Promise<void>) {
  const image = sharp(bytes, { limitInputPixels: 25_000_000, failOn: "error" }).rotate()
  for (const width of sizes) {
    const data = await image.clone().resize({ width, withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 }).toBuffer()
    await save(width, data)
  }
}

export async function processBatch(
  client: S3Client, bucket: string, keys: Set<string>, urls: string[],
  retryAfter: Map<string, number>, stopped: () => boolean,
  download = downloadPublicImage,
) {
  const pending = pendingImages(urls, keys)
  let attempted = 0
  let completed = 0
  for (const [id, job] of pending) {
    if (stopped() || attempted >= batchSize) break
    if ((retryAfter.get(id) ?? 0) > Date.now()) continue
    attempted++
    try {
      const { bytes } = await download(job.url, true)
      await renderThumbnails(bytes, job.widths, async (width, data) => {
        const key = `${prefix}${id}/${width}.webp`
        const command = new PutObjectCommand({
          Bucket: bucket, Key: key, Body: data, ContentType: "image/webp",
          CacheControl: "public, max-age=86400", IfNoneMatch: "*",
        })
        try {
          await client.send(command, { abortSignal: AbortSignal.timeout(15000) })
        } catch (error) {
          // A concurrent upload already created this exact file.
          if (!(error instanceof Error) || error.name !== "PreconditionFailed") throw error
        }
        keys.add(key)
      })
      retryAfter.delete(id)
      completed++
    } catch (error) {
      // A bad source must not block the next product. Never log the original URL.
      retryAfter.set(id, Date.now() + 30 * 60_000)
      console.warn("[thumbnail] retry scheduled", id, error instanceof Error ? error.name : "Error")
    }
    if (!stopped()) await delay(1000)
  }
  return { attempted, completed, pending: pending.size - completed }
}
