import { NextRequest, NextResponse } from "next/server"
import { fetchMegaMenuBanners } from "@/lib/medusa"
import bannerWebp from "@/lib/mega-menu-banner-webp.json"

const optimizedBanners: Record<string, { updatedAt: string; src: string } | undefined> = bannerWebp

export async function GET(req: NextRequest) {
  try {
    const handle = req.nextUrl.searchParams.get("handle")?.trim()
    if (!handle) {
      return NextResponse.json({ error: "handle is required" }, { status: 400 })
    }

    const banners = (await fetchMegaMenuBanners(handle)).map((banner) => {
      const optimized = optimizedBanners[banner.image_url]
      if (!optimized) return banner
      if (optimized.updatedAt === banner.updated_at) {
        return { ...banner, image_url: optimized.src }
      }

      // Admin can replace an image in place while the original URL is cached.
      if (!banner.updated_at) return banner
      const url = new URL(banner.image_url)
      url.searchParams.set("v", banner.updated_at)
      return { ...banner, image_url: url.toString() }
    })
    const response = NextResponse.json({ banners, count: banners.length, handle })
    response.headers.set(
      "Cache-Control",
      "public, s-maxage=60, stale-while-revalidate=300"
    )
    return response
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "failed"
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
