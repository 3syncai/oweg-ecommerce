import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3"
import { boundedUpload } from "../../../../lib/bounded-upload"
import { resolveUploadType, matchesMagicBytes, unsupportedFileError } from "../../../../lib/upload-file-type"
import { setAllowlistedCors } from "../../../../lib/store-cors-allowlist"
import { verifyVendorSignupUploadToken } from "../../../../lib/vendor-signup-upload-token"
import path from "path"
import { randomUUID } from "crypto"
import { verifyVendorToken } from "../../../vendor/_lib/token"

/**
 * POST /store/vendor/uploads
 *
 * Multipart upload endpoint used by the vendor portal seller-registration
 * form (logo, banner, cancel cheque, additional documents).
 *
 * Contract (set by `vendorSignupApi.uploadFile` in vendor-portal/lib/api/client.ts):
 *   FormData:
 *     - type:        'logo' | 'banner' | 'cancelcheque' | 'doc' | 'pancard'
 *     - vendorHint:  sanitized store name (used to namespace the S3 key)
 *     - file:        the binary file
 *   Response:
 *     { files: [{ url, key, filename, originalName, fieldName, type }], message }
 *
 * Modeled after /store/affiliate/upload-document but namespaces uploads
 * under `vendor/<vendorHint>/<type>/...` and tags each result with the
 * `type` value so the client can find the cancel-cheque URL again.
 */

function setCorsHeaders(res: MedusaResponse, req?: MedusaRequest) {
  setAllowlistedCors(res, req as { headers?: { origin?: string } })
}

function getS3Config() {
  return {
    s3Region: process.env.S3_REGION?.trim() || "",
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID?.trim() || "",
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY?.trim() || "",
    s3Bucket: process.env.S3_BUCKET?.trim() || "",
  }
}

function sanitizeForPath(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-zA-Z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .substring(0, 50) || "vendor"
  )
}

const SIGNUP_TYPES = new Set(["logo", "banner", "cancelcheque", "doc", "pancard"])
const ALLOWED_TYPES = new Set([...SIGNUP_TYPES, "report"])
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

function readPublishableKey(req: MedusaRequest): string {
  const headers = (req as any).headers || {}
  return String(
    headers["x-publishable-api-key"] ||
      headers["X-Publishable-Api-Key"] ||
      ""
  ).trim()
}

async function readVendorClaims(req: MedusaRequest) {
  const headers = (req as any).headers || {}
  const rawAuth = String(headers.authorization || headers.Authorization || "")
  const token = rawAuth.startsWith("Bearer ") ? rawAuth.slice(7).trim() : ""
  if (!token) return null
  return verifyVendorToken(token)
}

function expectedPublishableKey(): string {
  return (
    process.env.MEDUSA_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ||
    process.env.PUBLISHABLE_API_KEY ||
    ""
  ).trim()
}

export async function OPTIONS(req: MedusaRequest, res: MedusaResponse) {
  setCorsHeaders(res, req)
  return res.status(200).end()
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  setCorsHeaders(res, req)

  try {
    const expectedKey = expectedPublishableKey()
    const providedKey = readPublishableKey(req)
    if (!expectedKey || !providedKey || providedKey !== expectedKey) {
      return res.status(401).json({
        message: "Publishable API key required for vendor uploads.",
      })
    }

    const vendorClaims = await readVendorClaims(req)
    const signupToken = String(
      (req.headers as any)["x-vendor-signup-token"] || ""
    ).trim()
    const hasSignupToken = verifyVendorSignupUploadToken(signupToken)

    const { s3Region, s3AccessKeyId, s3SecretAccessKey, s3Bucket } = getS3Config()

    if (!s3Bucket || !s3AccessKeyId || !s3SecretAccessKey || !s3Region) {
      return res.status(500).json({
        message:
          "S3 configuration missing. Set S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY in the Medusa .env.",
      })
    }

    const s3Client = new S3Client({
      region: s3Region,
      credentials: {
        accessKeyId: s3AccessKeyId,
        secretAccessKey: s3SecretAccessKey,
      },
    })

    const configuredFileUrl = (process.env.S3_FILE_URL || "").replace(/\/$/, "").trim()
    const s3FileUrl =
      configuredFileUrl && configuredFileUrl.includes(s3Bucket)
        ? configuredFileUrl
        : `https://${s3Bucket}.s3.${s3Region}.amazonaws.com`

    const headers = (req as any).headers || {}
    const bb = boundedUpload(headers, res, { files: 1, totalSize: MAX_UPLOAD_BYTES })

    const results: Array<{
      url: string
      key: string
      filename: string
      originalName: string
      fieldName: string
      type: string
    }> = []

    let fileCount = 0
    let pendingUploads = 0
    let busboyFinished = false
    let vendorHint = ""
    // We need `type` before each file body lands, but multipart is streamed
    // in order — the frontend sends `type` and `vendorHint` first, then
    // `file`, which is the natural busboy order, so this is safe.
    let uploadType = "doc"
    let fileTooLarge = false

    const finished = new Promise<void>((resolve, reject) => {
      let resolved = false
      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true
          reject(new Error("Upload timeout — no files received within 30 seconds"))
        }
      }, 30_000)

      const checkComplete = () => {
        if (busboyFinished && pendingUploads === 0 && !resolved) {
          resolved = true
          clearTimeout(timeout)
          resolve()
        }
      }

      bb.on("field", (name: string, value: string) => {
        if (name === "type") {
          uploadType = ALLOWED_TYPES.has(value) ? value : "doc"
        } else if (name === "vendorHint") {
          vendorHint = value
        }
      })

      bb.on(
        "file",
        (
          name: string,
          file: NodeJS.ReadableStream,
          info: { filename: string; encoding: string; mimeType: string }
        ) => {
          // Reports: vendor JWT. Signup docs: short-lived x-vendor-signup-token.
          if (uploadType === "report" && !vendorClaims) {
            file.resume()
            if (!resolved) {
              resolved = true
              clearTimeout(timeout)
              reject(Object.assign(new Error("Vendor authentication required for report uploads."), { statusCode: 401 }))
            }
            return
          }
          if (SIGNUP_TYPES.has(uploadType) && !vendorClaims && !hasSignupToken) {
            file.resume()
            if (!resolved) {
              resolved = true
              clearTimeout(timeout)
              reject(
                Object.assign(
                  new Error(
                    "Signup upload session required. Call POST /store/vendor/upload-session first."
                  ),
                  { statusCode: 401 }
                )
              )
            }
            return
          }
          if (uploadType !== "report" && !SIGNUP_TYPES.has(uploadType)) {
            file.resume()
            if (!resolved) {
              resolved = true
              clearTimeout(timeout)
              reject(Object.assign(new Error("Unsupported upload type."), { statusCode: 400 }))
            }
            return
          }

          fileCount++
          pendingUploads++

          const detected = resolveUploadType(info.filename, info.mimeType, ["image", "pdf"])
          if (!detected) {
            file.resume()
            pendingUploads--
            if (!resolved) {
              resolved = true
              clearTimeout(timeout)
              reject(unsupportedFileError())
            }
            return
          }
          const filename = (info.filename || "file").replace(/[^a-zA-Z0-9._-]/g, "_")
          const extension = detected.extension
          const uniqueId = randomUUID().substring(0, 8)
          const storedFilename = `${uniqueId}${extension}`

          const sanitizedVendor = sanitizeForPath(
            vendorClaims?.vendor_id || vendorHint || "vendor"
          )
          const fieldName = name || "file"
          const s3Key = `vendor/${sanitizedVendor}/${uploadType}/${storedFilename}`

          const fileChunks: Buffer[] = []

          file.on("data", (chunk: Buffer) => {
            fileChunks.push(chunk)
          })

          file.on("limit", () => {
            fileTooLarge = true
          })

          file.on("end", async () => {
            try {
              if (fileTooLarge) {
                throw Object.assign(new Error("File exceeds 10MB limit."), {
                  statusCode: 413,
                })
              }
              const fileBuffer = Buffer.concat(fileChunks)
              if (!matchesMagicBytes(fileBuffer, detected.contentType)) throw unsupportedFileError()

              const command = new PutObjectCommand({
                Bucket: s3Bucket,
                Key: s3Key,
                Body: fileBuffer,
                ContentType: detected.contentType,
              })

              await s3Client.send(command)

              const fileUrl = `${s3FileUrl}/${s3Key}`
              results.push({
                url: fileUrl,
                key: s3Key,
                filename: storedFilename,
                originalName: filename,
                fieldName,
                type: uploadType,
              })

              pendingUploads--
              checkComplete()
            } catch (uploadError: any) {
              console.error("[vendor/uploads] S3 upload error:", uploadError)
              pendingUploads--
              if (!resolved) {
                resolved = true
                clearTimeout(timeout)
                reject(uploadError)
              }
            }
          })

          file.on("error", (err: any) => {
            console.error("[vendor/uploads] File stream error:", err)
            pendingUploads--
            if (!resolved) {
              resolved = true
              clearTimeout(timeout)
              reject(err)
            }
          })
        }
      )

      bb.on("finish", () => {
        busboyFinished = true
        checkComplete()
      })

      bb.on("error", (err: any) => {
        console.error("[vendor/uploads] Busboy error:", err)
        if (!resolved) {
          resolved = true
          clearTimeout(timeout)
          reject(err)
        }
      })

      ;(req as any).pipe(bb)
    })

    await finished

    if (fileCount === 0) {
      return res.status(400).json({ message: "No file uploaded." })
    }

    return res.json({
      files: results,
      message: `Successfully uploaded ${results.length} file(s)`,
    })
  } catch (error: any) {
    console.error("[vendor/uploads] Upload error:", error)
    const status = Number(error?.statusCode) || 500
    return res.status(status).json({
      message:
        status === 401 || status === 413 || status === 400
          ? error?.message || "Upload rejected"
          : "Failed to upload vendor documents",
      error: error?.message || String(error),
    })
  }
}
