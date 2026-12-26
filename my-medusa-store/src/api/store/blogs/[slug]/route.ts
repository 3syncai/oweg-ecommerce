import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type BlogModuleService from "../../../../modules/blog/service"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const post = await (req.scope.resolve("blog") as BlogModuleService).retrievePublishedBlogPostBySlug(String(req.params.slug || ""))
    if (!post) return res.status(404).json({ message: "Blog post not found." })
    return res.setHeader("Cache-Control", "private, no-store").json({ post })
  } catch (error) { console.error("GET /store/blogs/:slug failed", error); return res.status(500).json({ message: "Could not load blog post." }) }
}
