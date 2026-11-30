import { NextResponse } from "next/server"
import { fetchMobileShopMenu } from "@/lib/medusa"

let pending: ReturnType<typeof fetchMobileShopMenu> | undefined

export async function GET() {
  try {
    pending ??= fetchMobileShopMenu().finally(() => { pending = undefined })
    const items = await pending
    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=120" },
    })
  } catch {
    return NextResponse.json({ message: "Shopping menu temporarily unavailable" }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    })
  }
}
