import type { MetadataRoute } from "next";
import {
  collectCategorySitemapPaths,
  fetchCategories,
  fetchProductSitemapEntries,
} from "@/lib/medusa";
import { productDetailPath } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site-url";
import { api as medusaApi } from "@/lib/medusa-client";

export const revalidate = 3600;

const STATIC_ROUTES: Array<{
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
  priority: number;
}> = [
  { path: "/", changeFrequency: "daily", priority: 1 },
  { path: "/search", changeFrequency: "daily", priority: 0.9 },
  { path: "/brands", changeFrequency: "weekly", priority: 0.8 },
  { path: "/blog", changeFrequency: "daily", priority: 0.7 },
  { path: "/specials", changeFrequency: "daily", priority: 0.8 },
  { path: "/about", changeFrequency: "monthly", priority: 0.5 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.5 },
  { path: "/faq", changeFrequency: "monthly", priority: 0.5 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.3 },
  { path: "/privacy-policy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/delete-account", changeFrequency: "yearly", priority: 0.2 },
  { path: "/shipping-policy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/returns-policy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/coupon-policy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/reward-policy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/gift-card", changeFrequency: "monthly", priority: 0.4 },
  { path: "/affiliates", changeFrequency: "monthly", priority: 0.4 },
  { path: "/seller-registration", changeFrequency: "monthly", priority: 0.4 },
  { path: "/agent-registration", changeFrequency: "monthly", priority: 0.4 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: absoluteUrl(route.path),
    lastModified: now,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  try {
    const [categories, products] = await Promise.all([
      fetchCategories({ revalidate }),
      fetchProductSitemapEntries(revalidate),
    ]);

    for (const path of collectCategorySitemapPaths(categories)) {
      entries.push({
        url: absoluteUrl(path),
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }

    for (const product of products) {
      entries.push({
        url: absoluteUrl(productDetailPath(product.handle)),
        lastModified: product.updatedAt ?? now,
        changeFrequency: "weekly",
        priority: 0.6,
      });
    }
  } catch (error) {
    console.error("sitemap generation partial failure", error);
  }

  try {
    // Sitemap is revalidated hourly; use a revalidating fetch here instead of
    // medusaApi's default no-store so Next can generate /sitemap.xml at build.
    const response = await medusaApi("/store/blogs", {
      cache: "force-cache",
      next: { revalidate },
    });
    if (response.ok) {
      const data = await response.json() as { posts?: Array<{ slug: string; published_at?: string | null; updated_at?: string | null }> };
      for (const post of data.posts || []) {
        entries.push({ url: absoluteUrl(`/blog/${encodeURIComponent(post.slug)}`), lastModified: post.updated_at || post.published_at || now, changeFrequency: "monthly", priority: 0.5 });
      }
    }
  } catch (error) {
    console.error("blog sitemap generation partial failure", error);
  }

  return entries;
}
