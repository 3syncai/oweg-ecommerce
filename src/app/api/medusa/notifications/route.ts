import { NextRequest, NextResponse } from 'next/server'
import { medusaStoreFetch, appendUpstreamCookies } from '@/lib/medusa-auth'
export const dynamic = 'force-dynamic'
const ALLOWED_QUERY = ['offset','limit','unread','category']
async function proxy(req: NextRequest) {
  // Block cross-origin cookie-backed writes.
  if (req.method !== 'GET' && req.headers.get('origin') !== req.nextUrl.origin) return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 })
  try {
    const query = new URLSearchParams()
    for (const key of ALLOWED_QUERY) { const value = req.nextUrl.searchParams.get(key); if (value) query.set(key, value) }
    const qs = query.toString()
    const upstream = await medusaStoreFetch(`/store/notifications${qs ? `?${qs}` : ''}`, {
      method: req.method, forwardedCookie: req.headers.get('cookie') || '',
      headers: { 'content-type': 'application/json' },
      body: req.method === 'GET' ? undefined : JSON.stringify(await req.json().catch(() => ({}))),
      signal: AbortSignal.timeout(8000), cache: 'no-store',
    })
    const response = NextResponse.json(await upstream.json().catch(() => ({})), { status: upstream.status, headers: { 'Cache-Control': 'private, no-store' } })
    appendUpstreamCookies(response, upstream)
    return response
  } catch { return NextResponse.json({ error: 'Notifications are temporarily unavailable.' }, { status: 503 }) }
}
export { proxy as GET, proxy as POST }
