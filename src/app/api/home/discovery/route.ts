import { NextRequest, NextResponse } from "next/server"
import { getHomeDiscoveryPage } from "@/lib/home-discovery"
import { DISCOVERY_PAGE_SIZE } from "@/lib/home-discovery-rows"

export const dynamic = "force-dynamic"
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("offset") || "0"
  const limit = Number(request.nextUrl.searchParams.get("limit") ?? DISCOVERY_PAGE_SIZE)
  if (!Number.isInteger(limit) || limit < 1 || limit > DISCOVERY_PAGE_SIZE) {
    return NextResponse.json({ error: "Invalid product limit" }, { status: 400 })
  }
  if (!/^\d{1,7}$/.test(raw) || Number(raw) > 1_000_000) {
    return NextResponse.json({ error: "Invalid product offset" }, { status: 400 })
  }
  try {
    const { page, expiresAt } = await getHomeDiscoveryPage(Number(raw), limit)
    const remaining = expiresAt - Date.now()
    if (remaining <= 0) throw new Error("Discovery page expired")
    const sharedSeconds = Math.min(30, Math.floor(remaining / 1000))
    return NextResponse.json(page, {
      headers: { "Cache-Control": `public, max-age=0, s-maxage=${sharedSeconds}, must-revalidate` },
    })
  } catch {
    return NextResponse.json({ error: "Unable to load more products. Please try again." }, {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "3" },
    })
  }
}
