import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile, readdir, stat, unlink } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import sharp from "sharp"
import type { ProductRow } from "./catalogue"

const directory = join(process.env.OWEG_EXPORT_CACHE_DIR || tmpdir(), "oweg-export-thumbnails")
const seedDirectory = process.env.OWEG_EXPORT_THUMBNAIL_SEED_DIR
const budget = 128 * 1024 * 1024
const maxDownload = 5 * 1024 * 1024
const maxAge = 24 * 3600 * 1000

export function allowedImage(value: string) {
  try {
    const url = new URL(value)
    const bucket = process.env.S3_BUCKET || process.env.AWS_S3_BUCKET
    const region = process.env.S3_REGION
    const hosts = new Set(["giftvision.in", "cdn.storehippo.com",
      ...(process.env.OWEG_EXPORT_IMAGE_HOSTS || "").split(",").map(host => host.trim().toLowerCase())])
    if (bucket && region) hosts.add(`${bucket}.s3.${region}.amazonaws.com`)
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      !url.search && !url.hash && hosts.has(url.hostname) && url.href.length <= 2048 ? url.href : null
  } catch {
    return null
  }
}

async function download(url: string) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(6000) })
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxDownload) {
    await response.body?.cancel()
    throw new Error("Image unavailable")
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength
    if (size > maxDownload) throw new Error("Image too large")
    chunks.push(Buffer.from(part))
  }
  const input = sharp(Buffer.concat(chunks), { limitInputPixels: 16_000_000 })
  const { format } = await input.metadata()
  if (!format || !["jpeg", "png", "webp", "avif", "heif"].includes(format)) throw new Error("Unsupported image")
  return input.rotate().resize(128,128,{fit:"contain",background:"white"}).flatten({background:"white"})
    .jpeg({ quality: 80 }).toBuffer()
}

async function cachedThumbnail(url: string) {
  const name = createHash("sha256").update(url).digest("hex") + ".jpg"
  const file = join(directory, name)
  try {
    const info = await stat(file)
    if (Date.now() - info.mtimeMs < maxAge) return await readFile(file)
  } catch {
    // Cache misses are expected on the first export.
  }
  // A verified, URL-keyed thumbnail can serve an immutable CDN asset even
  // when the origin blocks the worker. Keep the seed outside the managed cache.
  if (seedDirectory && new URL(url).hostname === "cdn.storehippo.com") {
    const seed = join(seedDirectory, name)
    try {
      const info = await stat(seed)
      if (info.isFile() && info.size <= 128 * 1024) return await readFile(seed)
    } catch {
      // New catalogue images may have no seed yet.
    }
  }
  const image = await download(url)
  const temp = file + "." + randomUUID() + ".tmp"
  await writeFile(temp, image, { mode: 0o600 })
  await rename(temp, file)
  return image
}

export async function pruneThumbnails() {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const files: Array<{ file: string; size: number; updated: number }> = []
  for (const name of await readdir(directory)) {
    if (!/^[a-f0-9]{64}\.jpg(\.[a-f0-9-]+\.tmp)?$/.test(name)) continue
    const file = join(directory, name)
    const info = await stat(file)
    files.push({ file, size: info.size, updated: info.mtimeMs })
  }
  let bytes = 0
  for (const entry of files.sort((a, b) => b.updated - a.updated)) {
    bytes += entry.size
    if (bytes > budget || Date.now() - entry.updated > maxAge) await unlink(entry.file)
  }
}

export async function productThumbnails(rows: ProductRow[], stopAt: number) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const urls = [...new Set(rows.map(row => row.image).filter((url): url is string => !!url))]
  const images = new Map<string, Buffer>()
  let next = 0
  let bytes = 0
  async function fetchNext() {
    while (next < urls.length && Date.now() < stopAt) {
      const key = urls[next++]
      const url = allowedImage(key)
      if (!url) continue
      try {
        const image = await cachedThumbnail(url)
        bytes += image.length
        if (bytes <= 48 * 1024 * 1024) images.set(key, image)
      } catch {
        // Keep the catalogue row and its source link when an image fails.
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, fetchNext))
  return images
}
