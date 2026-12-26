import { NextResponse } from "next/server"
import { fetchFeaturedBrands } from "@/lib/medusa"
import { getCollectionLogoUrl } from "@/lib/brand-logos"
import brandLogoWebp from "@/lib/featured-brand-logo-webp.json"

const optimizedLogos: Readonly<Record<string, string>> = brandLogoWebp

export async function GET() {
  try {
    const collections = (await fetchFeaturedBrands()).map((collection) => {
      const logoUrl = getCollectionLogoUrl(collection.metadata)
      if (!logoUrl || !Object.hasOwn(optimizedLogos, logoUrl)) return collection

      return {
        ...collection,
        metadata: { ...collection.metadata, brand_logo_url: optimizedLogos[logoUrl] },
      }
    })
    const response = NextResponse.json({ collections })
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
