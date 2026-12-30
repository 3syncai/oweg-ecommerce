import type { Metadata } from "next"
import Link from "next/link"
import { absoluteUrl } from "@/lib/site-url"
import { blogDate, fetchBlogPosts } from "@/lib/blog-api"

export const metadata: Metadata = { title: "OWEG Blog | Ideas for your home", description: "Read the latest stories, guides and updates from OWEG.", alternates: { canonical: absoluteUrl("/blog") } }
export const revalidate = 300

export default async function BlogIndexPage() {
  const result = await fetchBlogPosts().then(posts => ({ posts, failed: false as const })).catch(() => ({ posts: [], failed: true as const }))
  const { posts, failed } = result
  return <main className="oweg-container min-h-[60vh] py-10 md:py-16"><header className="mb-9"><p className="mb-2 text-sm font-semibold uppercase tracking-[0.18em] text-green-700">OWEG Journal</p><h1 className="text-3xl font-semibold md:text-4xl">Blog</h1><p className="mt-3 max-w-2xl text-gray-600">Ideas, useful guides and updates for everyday living.</p></header>
    {failed ? <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center text-amber-950">Blog posts are temporarily unavailable. Please try again in a little while.</div> : posts.length ? <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{posts.map(post => <article key={post.id} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"><Link href={`/blog/${encodeURIComponent(post.slug)}`} className="block"><div className="aspect-[4/3] bg-gray-100">{post.images?.[0]?.url ? <img src={post.images[0].url} alt={post.images[0].alt_text || post.title} className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-gray-400">OWEG Blog</div>}</div><div className="p-5"><p className="text-sm text-gray-500">{blogDate(post.published_at)}{post.published_by ? ` · By ${post.published_by}` : ""}</p><h2 className="mt-2 text-xl font-semibold text-gray-900">{post.title}</h2><p className="mt-3 line-clamp-3 whitespace-pre-line text-gray-600">{post.content}</p><span className="mt-5 inline-block font-medium text-green-700">Read article →</span></div></Link></article>)}</div> : <div className="rounded-2xl border border-dashed border-gray-300 p-10 text-center text-gray-600">No blog posts have been published yet.</div>}
  </main>
}
