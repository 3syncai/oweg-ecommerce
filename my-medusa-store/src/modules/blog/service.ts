import { MedusaError, MedusaService } from "@medusajs/framework/utils"
import { randomUUID } from "node:crypto"
import BlogPost from "./models/blog-post"

export type BlogImageAsset = {
  url: string
  key: string
  alt_text: string
}

export type BlogStatus = "published" | "unpublished"
export type BlogImageLayout = "horizontal" | "grid"
export type BlogDisplaySize = "small" | "medium" | "large"

export type BlogPostInput = {
  title: string
  content: string
  published_by: string
  images: BlogImageAsset[]
  image_layout: BlogImageLayout
  image_size: BlogDisplaySize
  text_size: BlogDisplaySize
}

export function createBlogSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110)
    .replace(/-+$/g, "")

  return slug || `blog-${randomUUID().slice(0, 8)}`
}

class BlogModuleService extends MedusaService({ BlogPost }) {
  private async uniqueSlug(title: string, excludeId?: string): Promise<string> {
    const base = createBlogSlug(title)
    for (let suffix = 0; suffix < 1000; suffix += 1) {
      const candidate = suffix === 0 ? base : `${base}-${suffix + 1}`
      const matches = await this.listBlogPosts({ slug: candidate }, { take: 2 })
      if (!matches.some((post) => post.id !== excludeId)) return candidate
    }
    throw new MedusaError(MedusaError.Types.CONFLICT, "Unable to create a unique blog URL")
  }

  async listAdminBlogPosts() {
    const posts = [] as Awaited<ReturnType<typeof this.listBlogPosts>>
    for (let skip = 0; ; skip += 100) {
      const page = await this.listBlogPosts({}, {
        take: 100,
        skip,
        order: { created_at: "DESC" },
      })
      posts.push(...page)
      if (page.length < 100) return posts
    }
  }

  async listPublishedBlogPosts() {
    const posts = [] as Awaited<ReturnType<typeof this.listBlogPosts>>
    for (let skip = 0; ; skip += 100) {
      const page = await this.listBlogPosts(
        { status: "published" },
        { take: 100, skip, order: { published_at: "DESC" } },
      )
      posts.push(...page)
      if (page.length < 100) return posts
    }
  }

  async retrievePublishedBlogPostBySlug(slug: string) {
    const matches = await this.listBlogPosts(
      { slug, status: "published" },
      { take: 1 },
    )
    return matches[0] || null
  }

  async createPublishedBlogPost(input: BlogPostInput) {
    const slug = await this.uniqueSlug(input.title)
    return this.createBlogPosts({
      ...input,
      // Medusa types JSON columns as records, but the blog stores an array.
      images: input.images as unknown as Record<string, unknown>,
      slug,
      status: "published",
      published_at: new Date(),
    })
  }

  async updateBlogPost(id: string, input: BlogPostInput) {
    const existing = await this.retrieveBlogPost(id)
    const slug = input.title === existing.title
      ? existing.slug
      : await this.uniqueSlug(input.title, id)
    return this.updateBlogPosts({
      id,
      ...input,
      images: input.images as unknown as Record<string, unknown>,
      slug,
    })
  }

  async setBlogPostStatus(id: string, status: BlogStatus) {
    const existing = await this.retrieveBlogPost(id)
    return this.updateBlogPosts({
      id,
      status,
      published_at: status === "published"
        ? existing.published_at || new Date()
        : existing.published_at,
    })
  }

  async removeBlogPost(id: string) {
    await this.retrieveBlogPost(id)
    return this.deleteBlogPosts(id)
  }
}

export default BlogModuleService
