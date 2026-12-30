import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { absoluteUrl } from "@/lib/site-url"
import { blogDate, fetchBlogPost } from "@/lib/blog-api"

type Props = { params: Promise<{ slug: string }> }
export const revalidate = 300

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const post = await fetchBlogPost(slug)
  if (!post) return { title: "Blog post not found | OWEG" }
  return { title: `${post.title} | OWEG Blog`, description: post.content.slice(0, 155), alternates: { canonical: absoluteUrl(`/blog/${encodeURIComponent(post.slug)}`) }, openGraph: { title: post.title, description: post.content.slice(0, 200), type: "article", publishedTime: post.published_at || undefined, authors: post.published_by ? [post.published_by] : undefined, images: post.images?.map(image => image.url) } }
}

export default async function BlogPostPage({ params }: Props) {
  const { slug } = await params
  const post = await fetchBlogPost(slug)
  if (!post) notFound()
  const articleUrl = absoluteUrl(`/blog/${encodeURIComponent(post.slug)}`)
  const jsonLd = { "@context": "https://schema.org", "@type": "BlogPosting", headline: post.title, datePublished: post.published_at || undefined, dateModified: post.updated_at || post.published_at || undefined, author: { "@type": "Person", name: post.published_by }, image: post.images?.map(image => image.url), mainEntityOfPage: articleUrl }
  const imageLayout = post.image_layout || "grid"
  const imageSize = post.image_size || "medium"
  const textSize = post.text_size || "medium"
  const galleryWidth = { small: "max-w-xl", medium: "max-w-3xl", large: "max-w-5xl" }[imageSize]
  const imageHeight = { small: "h-40", medium: "h-64", large: "h-96" }[imageSize]
  const textClass = { small: "text-sm leading-7", medium: "text-base leading-8", large: "text-xl leading-9" }[textSize]
  const singleImage = post.images?.length === 1
  return <main className="oweg-container min-h-[60vh] max-w-5xl py-9 md:py-14"><Link href="/blog" className="text-sm font-medium text-green-700">← All blog posts</Link><article className="mt-7"><header className="mx-auto mb-8 max-w-3xl text-center"><h1 className="text-3xl font-semibold leading-tight md:text-5xl">{post.title}</h1><p className="mt-4 text-gray-600">{post.published_by ? `Published by ${post.published_by}` : ""}{post.published_by && post.published_at ? " · " : ""}{blogDate(post.published_at)}</p></header>
      {post.images?.length > 0 && <div className={`mx-auto mb-9 ${galleryWidth} ${imageLayout === "horizontal" ? "flex snap-x gap-4 overflow-x-auto pb-2" : `grid gap-4 ${singleImage ? "grid-cols-1" : "grid-cols-2"}`}`}>{post.images.map((image, index) => <figure key={`${image.url}-${index}`} className={`overflow-hidden rounded-xl bg-gray-100 ${imageLayout === "horizontal" ? "w-[84%] shrink-0 snap-start sm:w-[68%]" : "w-full"}`}><img src={image.url} alt={image.alt_text || post.title} className={`${imageHeight} w-full object-contain`} /></figure>)}</div>}
      <div className={`mx-auto max-w-3xl whitespace-pre-wrap break-words text-gray-800 ${textClass}`}>{post.content}</div></article><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} /></main>
}
