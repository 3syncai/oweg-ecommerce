import { api as medusaApi } from "@/lib/medusa-client"

export type BlogImage = { url: string; key?: string; alt_text?: string }
export type BlogPost = { id: string; title: string; slug: string; content: string; published_by: string; images: BlogImage[]; image_layout?: "horizontal" | "grid"; image_size?: "small" | "medium" | "large"; text_size?: "small" | "medium" | "large"; published_at: string | null; updated_at?: string | null }

export async function fetchBlogPosts(): Promise<BlogPost[]> {
  const response = await medusaApi("/store/blogs")
  if (!response.ok) throw new Error(`Blog API returned ${response.status}`)
  const data = await response.json() as { posts?: BlogPost[] }
  return Array.isArray(data.posts) ? data.posts : []
}

export async function fetchBlogPost(slug: string): Promise<BlogPost | null> {
  try {
    const response = await medusaApi(`/store/blogs/${encodeURIComponent(slug)}`)
    if (response.status === 404) return null
    if (!response.ok) return null
    const data = await response.json() as { post?: BlogPost }
    return data.post || null
  } catch { return null }
}

export function blogDate(value?: string | null) {
  if (!value) return ""
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(date)
}
