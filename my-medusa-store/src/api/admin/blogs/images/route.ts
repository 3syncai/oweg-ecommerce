import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import multer from "multer"
import s3Service from "../../../../services/s3-service"

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 0 } }).array("files", 10)
function validImage(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png"
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg"
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp"
  return null
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  try { await new Promise<void>((resolve, reject) => upload(req as never, res as never, (error) => error ? reject(error) : resolve())) }
  catch { return res.status(400).json({ message: "Choose up to 10 PNG, JPEG or WebP images, each up to 5 MB." }) }
  const files = (req as MedusaRequest & { files?: Express.Multer.File[] }).files || []
  if (!files.length) return res.status(400).json({ message: "Choose at least one image." })
  const uploaded: Array<{ url: string; key: string; alt_text: string }> = []
  try {
    for (const file of files) {
      const mimeType = validImage(file.buffer)
      if (!mimeType) throw new Error("One of the files is not a valid PNG, JPEG or WebP image.")
      const saved = await s3Service.uploadBlogImage(file.buffer, file.originalname, mimeType)
      uploaded.push({ ...saved, alt_text: file.originalname.replace(/\.[^.]+$/, "").slice(0, 180) })
    }
    return res.status(201).json({ images: uploaded })
  } catch (error) {
    await Promise.allSettled(uploaded.map((image) => s3Service.deleteBlogImage(image.key)))
    return res.status(400).json({ message: error instanceof Error ? error.message : "Image upload failed." })
  }
}
