import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type BlogModuleService from "../../../modules/blog/service"
import type { BlogPostInput } from "../../../modules/blog/service"
import { deleteBlogAssets } from "../../../lib/blog-images"

function service(req: MedusaRequest) {
  return req.scope.resolve("blog") as BlogModuleService
}

function inputOf(body: unknown): BlogPostInput {
  const value = body && typeof body === "object" ? body as Record<string, unknown> : {}
  const title = typeof value.title === "string" ? value.title.trim() : ""
  const content = typeof value.content === "string" ? value.content.trim() : ""
  const published_by = typeof value.published_by === "string" ? value.published_by.trim() : ""
  const images = Array.isArray(value.images) ? value.images : []
  const image_layout = value.image_layout === "horizontal" ? "horizontal" : "grid"
  const image_size = ["small", "medium", "large"].includes(String(value.image_size)) ? value.image_size as "small" | "medium" | "large" : "medium"
  const text_size = ["small", "medium", "large"].includes(String(value.text_size)) ? value.text_size as "small" | "medium" | "large" : "medium"
  if (!title || title.length > 180) throw new Error("Title is required and must be 180 characters or fewer.")
  if (!content) throw new Error("Blog content is required.")
  if (!published_by || published_by.length > 100) throw new Error("Published by is required and must be 100 characters or fewer.")
  if (images.length > 10 || images.some((item) => !item || typeof item !== "object" || typeof (item as { url?: unknown }).url !== "string" || typeof (item as { key?: unknown }).key !== "string" || !(item as { key: string }).key.startsWith("blog/"))) {
    throw new Error("Upload up to 10 valid blog images.")
  }
  return { title, content, published_by, images: images as Array<{ url: string; key: string; alt_text: string }>, image_layout, image_size, text_size }
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try { return res.json({ posts: await service(req).listAdminBlogPosts() }) }
  catch (error) { console.error("GET /admin/blogs failed", error); return res.status(500).json({ message: "Could not load blog posts." }) }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try { return res.status(201).json({ post: await service(req).createPublishedBlogPost(inputOf(req.body)) }) }
  catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "Could not create blog post." }) }
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = req.body as Record<string, unknown>
    const blog = service(req)
    if (body?.action === "status" && (body.status === "published" || body.status === "unpublished")) {
      return res.json({ post: await blog.setBlogPostStatus(String(body.id || ""), body.status) })
    }
    const id = String(body?.id || "")
    const existing = await blog.retrieveBlogPost(id)
    const nextInput = inputOf(body)
    const post = await blog.updateBlogPost(id, nextInput)
    const retainedKeys = new Set(nextInput.images.map((image) => image.key))
    const previousImages = Array.isArray(existing.images) ? existing.images : []
    await deleteBlogAssets(previousImages.filter((image: { key?: string }) => !retainedKeys.has(image?.key || "")))
    return res.json({ post })
  } catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "Could not update blog post." }) }
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    const id = String((req.query as Record<string, unknown>).id || "")
    if (!id) return res.status(400).json({ message: "Blog post ID is required." })
    const blog = service(req)
    const existing = await blog.retrieveBlogPost(id)
    await blog.removeBlogPost(id)
    await deleteBlogAssets(existing.images || [])
    return res.status(200).json({ id, deleted: true })
  } catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "Could not delete blog post." }) }
}
