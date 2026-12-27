import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { mkdir, writeFile, rename, readdir, unlink, stat } from "node:fs/promises"
import { createReadStream } from "node:fs"
import { join, resolve } from "node:path"

export const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
const configuredBucket = process.env.OWEG_EXPORT_BUCKET?.trim().toLowerCase()
const catalogueBucket = (process.env.S3_BUCKET || process.env.AWS_S3_BUCKET)?.trim().toLowerCase()
const region = (process.env.S3_REGION || process.env.AWS_REGION)?.trim()
const sharedBucket = !!configuredBucket && configuredBucket === catalogueBucket
const publicLinks = sharedBucket && process.env.OWEG_EXPORT_PUBLIC_LINKS === "true"
const validPublicHost = region && /^[a-z0-9-]+$/.test(region)
  && configuredBucket && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(configuredBucket)
const bucket = !sharedBucket || (publicLinks && validPublicHost) ? configuredBucket : undefined
const local = process.env.NODE_ENV !== "production" && process.env.OWEG_EXPORT_LOCAL_DIR
const directory = local ? resolve(local) : null
const client = bucket && !directory ? new S3Client({
  region,
  maxAttempts: 2,
  credentials: process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY ? {
    accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  } : undefined,
}) : null

export function storageConfigured() {
  return Boolean(client || directory)
}

export const filename = (at: Date) => `OWEG-Product-Catalogue-${at.toISOString().slice(0,10)}.xlsx`
const reportKey = (id: string, attempt: number) => `product-catalogue/${id}-${attempt}.xlsx`
const validKey = /^product-catalogue\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9]\.xlsx$/

export async function saveFile(id: string, attempt: number, bytes: Buffer, at: Date) {
  const name = `${id}-${attempt}.xlsx`
  const key = reportKey(id, attempt)
  if (!validKey.test(key)) throw new Error("Invalid file reference")
  if (client && bucket) {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentType: contentType,
      IfNoneMatch: "*",
      ContentDisposition: `attachment; filename="${filename(at)}"`,
      CacheControl: "private, no-store", ServerSideEncryption: "AES256",
    }), { abortSignal: AbortSignal.timeout(45000) })
  } else if (directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, name)
    await writeFile(file + ".tmp", bytes, { mode: 0o600 })
    await rename(file + ".tmp", file)
  } else {
    throw new Error("Configure private export storage")
  }
  return key
}

export async function downloadFile(key: string) {
  if (!validKey.test(key)) throw new Error("Invalid file reference")
  if (client && bucket) {
    if (publicLinks) return { url: `https://${bucket}.s3.${region}.amazonaws.com/${key}` }
    const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 60 })
    return { url }
  }
  if (!directory) throw new Error("Export storage is unavailable")
  const file = join(directory, key.slice("product-catalogue/".length))
  await stat(file)
  return { stream: createReadStream(file) }
}

// Only remove keys belonging to this completed job, including interrupted uploads.
// Keep the job in PostgreSQL until S3 confirms cleanup so a later tick can retry.
export async function cleanupPublicFiles(id: string, attempts: number) {
  if (!publicLinks || !client || !bucket) return
  for (let attempt = 1; attempt <= Math.min(attempts, 3); attempt++) {
    const key = reportKey(id, attempt)
    if (!validKey.test(key)) throw new Error("Invalid file reference")
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(10000) })
  }
}

export async function cleanupLocalFiles() {
  if (!directory || client) return
  await mkdir(directory, { recursive: true, mode: 0o700 })
  for (const name of await readdir(directory)) {
    if (!/^[a-f0-9-]{36}-[1-9]\.xlsx(\.tmp)?$/.test(name)) continue
    const file = join(directory, name)
    if (Date.now() - (await stat(file)).mtimeMs > 86400000) await unlink(file)
  }
}
