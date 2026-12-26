import path from "path"

export type UploadKind = "image" | "video" | "pdf"

const TYPES: Record<string, { contentType: string; kind: UploadKind }> = {
  ".jpg": { contentType: "image/jpeg", kind: "image" },
  ".jpeg": { contentType: "image/jpeg", kind: "image" },
  ".png": { contentType: "image/png", kind: "image" },
  ".gif": { contentType: "image/gif", kind: "image" },
  ".webp": { contentType: "image/webp", kind: "image" },
  ".mp4": { contentType: "video/mp4", kind: "video" },
  ".mov": { contentType: "video/quicktime", kind: "video" },
  ".webm": { contentType: "video/webm", kind: "video" },
  ".pdf": { contentType: "application/pdf", kind: "pdf" },
}

export type ResolvedUpload = { extension: string; contentType: string }

/**
 * Server-side allowlist for uploads. The stored extension and Content-Type are derived
 * from the allowlist, never from client-supplied values, and the client MIME must agree.
 * SVG/HTML/JS and anything else is rejected (stored XSS when served from the bucket).
 */
export function resolveUploadType(
  filename: string | undefined,
  clientMimeType: string | undefined,
  kinds: UploadKind[]
): ResolvedUpload | null {
  const extension = path.extname(String(filename || "")).toLowerCase()
  const entry = TYPES[extension]
  if (!entry || !kinds.includes(entry.kind)) return null
  const mime = String(clientMimeType || "").toLowerCase().split(";")[0].trim()
  if (mime && mime !== "application/octet-stream") {
    const sameFamily = mime.startsWith(entry.kind === "pdf" ? "application/pdf" : `${entry.kind}/`)
    if (!sameFamily) return null
  }
  return { extension, contentType: entry.contentType }
}

/** Checks the file's leading bytes against the declared type. */
export function matchesMagicBytes(buf: Buffer, contentType: string): boolean {
  if (!buf || buf.length < 12) return false
  const ascii = (start: number, end: number) => buf.toString("latin1", start, end)
  switch (contentType) {
    case "image/jpeg":
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    case "image/png":
      return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case "image/gif":
      return ascii(0, 4) === "GIF8"
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
    case "application/pdf":
      return ascii(0, 5) === "%PDF-"
    case "video/mp4":
    case "video/quicktime":
      return ascii(4, 8) === "ftyp"
    case "video/webm":
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3
    default:
      return false
  }
}

export function unsupportedFileError() {
  return Object.assign(new Error("Unsupported or invalid file type"), { statusCode: 415 })
}
