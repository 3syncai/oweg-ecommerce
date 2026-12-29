import { unstable_cache } from "next/cache"
import { fetchDiscoveryProducts } from "./medusa"
import { inStockHomeProducts, homeProductKey, type HomeProduct } from "./home-products"
import { DISCOVERY_PAGE_SIZE } from "./home-discovery-rows"

export type HomeDiscoveryPage = { products: HomeProduct[]; nextOffset: number | null }
const SCAN_SIZE = 48
const MAX_SCAN_BATCHES = 2
const MAX_PAGE_AGE_MS = 60_000
const MAX_SHARED_OFFSET = 240
const MAX_CONCURRENT_LOADS = 4
type DiscoveryEntry = { page: HomeDiscoveryPage; expiresAt: number }
const pending = new Map<string, Promise<DiscoveryEntry>>()

export async function buildHomeDiscoveryPage(offset: number, limit = DISCOVERY_PAGE_SIZE): Promise<HomeDiscoveryPage> {
  const products: HomeProduct[] = []
  const seen = new Set<string>()
  let cursor = offset
  let more = false
  for (let batch = 0; batch < MAX_SCAN_BATCHES; batch++) {
    const result = await fetchDiscoveryProducts(cursor, SCAN_SIZE)
    if (!result.products.length) { more = false; break }
    for (const product of result.products) {
      cursor++
      const card = inStockHomeProducts([product])[0]
      if (card && !seen.has(homeProductKey(card))) {
        products.push(card)
        seen.add(homeProductKey(card))
      }
      if (products.length >= limit) break
    }
    more = cursor < result.count
    if (products.length >= limit || !more) break
  }
  return { products, nextOffset: more ? cursor : null }
}

async function loadDiscoveryPage(offset: number, limit = DISCOVERY_PAGE_SIZE): Promise<DiscoveryEntry> {
  const key = `${offset}:${limit}`
  const existing = pending.get(key)
  if (existing) return existing
  if (pending.size >= MAX_CONCURRENT_LOADS) throw new Error("Discovery is busy")
  const start = Date.now()
  const request = buildHomeDiscoveryPage(offset, limit).then(page => {
    console.info("[home-discovery] rebuilt", { offset, cards: page.products.length, durationMs: Date.now() - start })
    return { page, expiresAt: start + MAX_PAGE_AGE_MS }
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

const readSharedPage = unstable_cache(loadDiscoveryPage, ["home-discovery-cards-v1"], {
  revalidate: 30,
  tags: ["catalogue"],
})

export async function getHomeDiscoveryPage(offset: number, limit = DISCOVERY_PAGE_SIZE): Promise<DiscoveryEntry> {
  // Keep the persistent cache bounded even when a caller requests arbitrary offsets.
  if (offset > MAX_SHARED_OFFSET || limit !== DISCOVERY_PAGE_SIZE) return loadDiscoveryPage(offset, limit)
  const entry = await readSharedPage(offset)
  // Next can return a stale entry while refreshing it. At the hard deadline,
  // await the same bounded rebuild instead of serving the expired entry.
  return entry.expiresAt > Date.now() ? entry : loadDiscoveryPage(offset)
}
