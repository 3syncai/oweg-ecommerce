import s3Service from "../services/s3-service"

export async function deleteBlogAssets(images: unknown): Promise<void> {
  if (!Array.isArray(images)) return
  const keys = images.flatMap((image) => image && typeof image === "object" && typeof (image as { key?: unknown }).key === "string" ? [(image as { key: string }).key] : [])
  await Promise.allSettled(keys.map((key) => s3Service.deleteBlogImage(key)))
}
