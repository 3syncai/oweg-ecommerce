import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type BlogModuleService from "../../../modules/blog/service"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const posts = await (req.scope.resolve("blog") as BlogModuleService).listPublishedBlogPosts()
    return res.setHeader("Cache-Control", "private, no-store").json({ posts })
  } catch (error) { console.error("GET /store/blogs failed", error); return res.status(500).json({ message: "Could not load blog posts." }) }
}
