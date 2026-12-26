"use client"

import BrandLoader from "@/components/ui/BrandLoader";
import { useOnlineStatus, useSlowPending } from "@/hooks/useOnlineStatus";
import Link from "next/link"
import { ProductLink } from "@/components/modules/ProductLink"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense } from "react"
import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, CircleAlert, Heart, Search, SearchX, SlidersHorizontal, Star, WifiOff, X } from "lucide-react"
import Image from "next/image"
import styles from "@/components/shopping/Shopping.module.css"
import { ProductSortSelect } from "@/components/modules/ProductSortSelect"
import { parseProductSort, type ProductSort } from "@/lib/product-sort"

type SearchProduct = {
  id: string
  handle?: string
  title?: string
  description?: string
  thumbnail?: string
  brand?: string
  rating?: number
  price?: number | string
  mrp?: number | string
  discount?: number
}

const SEARCH_PAGE_SIZE = 24

const priceFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

const PRICE_OPTIONS = [
  { label: "Under \u20B91,000", value: "under1000" },
  { label: "\u20B91,000 - \u20B95,000", value: "1000-5000" },
  { label: "\u20B95,000 - \u20B910,000", value: "5000-10000" },
  { label: "\u20B910,000 - \u20B920,000", value: "10000-20000" },
  { label: "Over \u20B920,000", value: "over20000" },
] as const

function toSafePrice(value: SearchProduct["price"]): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function toSafeAmount(value: number | string | undefined): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function StarRow({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {Array.from({ length: 5 }).map((_, idx) => {
        const filled = idx < count
        return (
          <Star
            key={idx}
            className={filled ? "h-3.5 w-3.5 fill-amber-400 text-amber-400" : "h-3.5 w-3.5 text-slate-300"}
          />
        )
      })}
    </span>
  )
}

function SearchPageContent() {
  const router = useRouter()
  const online = useOnlineStatus()
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const params = useSearchParams()
  const q = params.get("q")?.trim() || ""
  const category = params.get("category")?.trim() || ""
  const categoryId = params.get("categoryId")?.trim() || ""
  const collection = params.get("collection")?.trim() || ""
  const collectionId = params.get("collectionId")?.trim() || ""
  const sort = parseProductSort(params.get("sort"))
  const requestedPage = Math.max(1, parseInt(params.get("page") || "1", 10) || 1)

  const [products, setProducts] = useState<SearchProduct[]>([])
  const filtered = products
  const [availableBrands, setAvailableBrands] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(Boolean(q))
  const slow = useSlowPending(loading && online)

  const [minRating, setMinRating] = useState<number | null>(null)
  const [selectedBrands, setSelectedBrands] = useState<string[]>([])
  const [priceRange, setPriceRange] = useState<string | null>(null)

  const pagesFromCount = Math.max(1, Math.ceil(totalCount / SEARCH_PAGE_SIZE))
  const totalPages = hasMore
    ? Math.max(pagesFromCount, Math.min(requestedPage, pagesFromCount) + 1)
    : pagesFromCount
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages)

  useEffect(() => {
    if (!q || !online) {
      setProducts([])
      setError(null)
      setLoading(false)
      setTotalCount(0)
      setHasMore(false)
      return
    }

    let cancelled = false
    const controller = new AbortController()

    async function fetchProducts() {
      setLoading(true)
      setError(null)
      try {
        const query = new URLSearchParams({
          q,
          page: String(requestedPage),
          pageSize: String(SEARCH_PAGE_SIZE),
        })
        if (categoryId) query.set("categoryId", categoryId)
        else if (category) query.set("category", category)
        if (collectionId) query.set("collectionId", collectionId)
        else if (collection) query.set("collection", collection)
        if (sort !== "default") query.set("sort", sort)

        if (minRating) query.set('minRating', String(minRating))
        selectedBrands.forEach(brand => query.append('brand', brand))
        if (priceRange === 'under1000') query.set('priceMax', '999.99')
        if (priceRange === '1000-5000') { query.set('priceMin', '1000'); query.set('priceMax', '5000') }
        if (priceRange === '5000-10000') { query.set('priceMin', '5000.01'); query.set('priceMax', '10000') }
        if (priceRange === '10000-20000') { query.set('priceMin', '10000.01'); query.set('priceMax', '20000') }
        if (priceRange === 'over20000') query.set('priceMin', '20000.01')
        const res = await fetch(`/api/search?${query.toString()}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
        if (!res.ok) throw new Error('Search unavailable')
        const data = await res.json()
        if (cancelled) return
        const result = Array.isArray(data)
          ? (data as SearchProduct[])
          : Array.isArray(data?.products)
            ? (data.products as SearchProduct[])
            : []
        setProducts(result)
        setAvailableBrands(Array.isArray(data?.brands) ? data.brands : [])
        setTotalCount(typeof data?.count === "number" ? data.count : result.length)
        setHasMore(data?.hasMore === true)
      } catch {
        if (!cancelled) {
          setError("We couldn’t load these results. Try the same search again.")
          setProducts([])
          setTotalCount(0)
          setHasMore(false)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    fetchProducts()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [online, q, category, categoryId, collection, collectionId, requestedPage, minRating, selectedBrands, priceRange, retry, sort])

  const changeSort = (nextSort: ProductSort) => {
    const next = new URLSearchParams(params.toString())
    next.delete("page")
    if (nextSort === "default") next.delete("sort")
    else next.set("sort", nextSort)
    window.history.pushState(null, "", `/search?${next.toString()}`)
  }

  const visibleBrands = Array.from(new Set([...selectedBrands, ...availableBrands])).slice(0, 12)

  const hasFilters = !!minRating || selectedBrands.length > 0 || !!priceRange
  const resetPage = () => {
    const next = new URLSearchParams(params.toString()); next.delete('page')
    router.replace(`/search?${next.toString()}`, { scroll: false })
  }
  const toggleBrand = (brand: string) => {
    resetPage()
    setSelectedBrands((prev) =>
      prev.includes(brand) ? prev.filter((item) => item !== brand) : [...prev, brand]
    )
  }
  const clearFilters = () => {
    resetPage()
    setMinRating(null)
    setSelectedBrands([])
    setPriceRange(null)
  }
  const goToPage = (page: number) => {
    const safe = Math.max(1, Math.min(page, totalPages))
    const next = new URLSearchParams(params.toString())
    if (safe <= 1) next.delete("page")
    else next.set("page", String(safe))
    router.replace(`/search?${next.toString()}`, { scroll: false })
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <div className={`${styles.page} min-h-screen`}>
      <div className={styles.container}>
        <div className={styles.heading}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Search Results</p>
              <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">
                {q ? `Results for "${q}"` : "Search products"}
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                {!online ? "Waiting for connection" : error ? "Search could not be loaded" : loading
                  ? "Looking for the best matches..."
                  : hasFilters
                    ? `${totalCount} matching products`
                    : `${totalCount} product${totalCount === 1 ? "" : "s"} found`}
              </p>
            </div>
          </div>
          {q && <ProductSortSelect value={sort} onChange={changeSort} defaultLabel="Best match" />}
        </div>

        <div className={styles.resultsLayout}>
          <aside className={styles.filterRail} data-open={mobileFiltersOpen} aria-label="Search filters">
            <button type="button" className={styles.mobileFilterToggle} onClick={() => setMobileFiltersOpen((open) => !open)} aria-expanded={mobileFiltersOpen} aria-controls="search-filter-options"><span className="inline-flex items-center gap-2"><SlidersHorizontal size={16} /> Filters {hasFilters ? `(${selectedBrands.length + (priceRange ? 1 : 0) + (minRating ? 1 : 0)})` : ''}</span><ChevronRight size={16} className={mobileFiltersOpen ? 'rotate-90' : ''} /></button>
            <div id="search-filter-options" className={styles.filterBody}>
            <div className="mb-4 hidden lg:flex items-center justify-between">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-800">
                <SlidersHorizontal className="h-4 w-4 text-emerald-700" />
                Filters
              </h2>
              {hasFilters ? (
                <button onClick={clearFilters} className="text-xs font-semibold text-rose-600">Clear all</button>
              ) : null}
            </div>
            <div className={`${styles.filterOptions} space-y-5`}>
              {visibleBrands.length > 0 ? (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Brand</h3>
                  <div className="space-y-1">
                    {visibleBrands.map((brand) => (
                      <label key={brand} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-50">
                        <input type="checkbox" checked={selectedBrands.includes(brand)} onChange={() => toggleBrand(brand)} className="h-4 w-4 accent-emerald-600" />
                        <span className="text-sm text-slate-700">{brand}</span>
                      </label>
                    ))}
                  </div>
                </section>
              ) : null}
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Price</h3>
                <div className="space-y-1">
                  {PRICE_OPTIONS.map((option) => (
                    <label key={option.value} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-50">
                      <input type="radio" name="price" checked={priceRange === option.value} onChange={() => { resetPage(); setPriceRange(priceRange === option.value ? null : option.value) }} className="h-4 w-4 accent-emerald-600" />
                      <span className="text-sm text-slate-700">{option.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            </div>
            </div>
          </aside>

          <main className={styles.resultsMain}>
            {hasFilters && <div className={styles.chips}>
              {selectedBrands.map((brand) => <button key={brand} type="button" className={styles.chip} onClick={() => toggleBrand(brand)} aria-label={`Remove ${brand} filter`}>{brand}<X size={12} aria-hidden="true" /></button>)}
              {priceRange && <button type="button" className={styles.chip} onClick={() => setPriceRange(null)} aria-label="Remove price filter">{PRICE_OPTIONS.find((option) => option.value === priceRange)?.label}<X size={12} aria-hidden="true" /></button>}
              <button type="button" className={styles.clearFilters} onClick={clearFilters}>Clear filters</button>
            </div>}
            {!online ? (
              <SearchMessage icon={WifiOff} title="Search is offline" description="Reconnect and we’ll load your search again." />
            ) : loading ? (
              <div role="status" aria-busy="true">
                <p className="mb-3 text-sm text-slate-600">{slow ? "Search is taking longer than usual…" : "Looking for products…"}</p>
                <div className={styles.productGrid} aria-hidden="true">
                  {[0, 1, 2, 3].map(id => <div key={id} className="h-48 rounded-2xl bg-[#edf3e9] motion-safe:animate-pulse sm:h-56" />)}
                </div>
              </div>
            ) : error ? (
              <SearchMessage icon={CircleAlert} title="Search is temporarily unavailable" description={error}>
                <button type="button" onClick={() => setRetry(value => value + 1)} className="mt-5 min-h-11 rounded-xl bg-[#155344] px-5 text-sm font-semibold text-white">Retry search</button>
              </SearchMessage>
            ) : (
              <>
                {filtered.length === 0 ? (
                  <SearchMessage
                    icon={q ? SearchX : Search}
                    title={q ? "No matching products" : "What are you looking for?"}
                    description={q ? (hasFilters ? "Try removing a filter to widen your search." : `No products match “${q}”. Try a shorter name, brand, or category.`) : "Use the search bar to find a product, brand, or category."}>
                    {q && (
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                        {hasFilters && <button type="button" onClick={clearFilters} className="min-h-11 rounded-xl border border-[#d5e3d3] px-5 text-sm font-semibold text-[#155344]">Clear filters</button>}
                        <Link href="/#home-categories" prefetch={false} className="inline-flex min-h-11 items-center rounded-xl bg-[#155344] px-5 text-sm font-semibold text-white">Browse categories</Link>
                      </div>
                    )}
                  </SearchMessage>
                ) : (
                  <div className={styles.productGrid}>
                    {filtered.map((product) => {
                      const price = toSafePrice(product.price)
                      const mrp = toSafeAmount(product.mrp)
                      const discount = typeof product.discount === "number"
                        ? product.discount
                        : (mrp > price && price > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0)
                      const href = `/productDetail/${product.handle || product.id}?id=${encodeURIComponent(product.id)}`
                      return (
                        <ProductLink key={product.id} href={href} className={`group ${styles.searchCard}`}>
                          <div className={styles.searchImage}>
                            {product.thumbnail ? (
                              <Image src={product.thumbnail} alt={product.title || "Product"} fill className="object-contain p-3" sizes="(max-width: 640px) 50vw, 25vw" />
                            ) : (
                              <div className="flex h-full items-center justify-center text-sm text-slate-400">No image</div>
                            )}
                            {discount > 0 ? (
                              <span className="absolute left-2 top-2 rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">{discount}% off</span>
                            ) : null}
                            <button type="button" className="absolute right-2 top-2 rounded-full bg-white/90 p-1.5 text-slate-500" aria-label="Wishlist" onClick={(e) => e.preventDefault()}>
                              <Heart className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="flex flex-1 flex-col gap-1.5 p-3.5">
                            {product.brand ? <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">{product.brand}</p> : null}
                            <h3 className="line-clamp-2 text-sm font-semibold text-slate-900">{product.title}</h3>
                            {typeof product.rating === "number" && product.rating > 0 ? <StarRow count={Math.min(5, Math.round(product.rating))} /> : null}
                            <div className="mt-auto flex items-baseline gap-2 pt-1">
                              <span className="text-base font-bold text-slate-900">{priceFormatter.format(price)}</span>
                              {mrp > price ? <span className="text-xs text-slate-400 line-through">{priceFormatter.format(mrp)}</span> : null}
                            </div>
                          </div>
                        </ProductLink>
                      )
                    })}
                  </div>
                )}
                {totalPages > 1 ? (
                  <div className="mt-8 flex items-center justify-center gap-3">
                    <button type="button" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-40">
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </button>
                    <span className="text-sm text-slate-600">Page {currentPage} of {totalPages}</span>
                    <button type="button" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= totalPages || !hasMore} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-40">
                      Next <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  )
}

function SearchMessage({ icon: Icon, title, description, children }: {
  icon: typeof Search;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div role="status" className="rounded-2xl border border-[#dce7d9] bg-white px-5 py-10 text-center sm:px-8">
      <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[#eef5ea] text-[#155344]"><Icon size={23} aria-hidden="true" /></span>
      <h2 className="text-lg font-bold text-[#17372f]">{title}</h2>
      <p className="mx-auto mt-2 max-w-sm break-words text-sm leading-6 text-slate-600">{description}</p>
      {children}
    </div>
  );
}

function SearchPageFallback() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-emerald-50/20 to-white">
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
        <div className="mb-5 rounded-2xl border border-emerald-100 bg-white/90 p-4 shadow-sm backdrop-blur sm:p-5">
          <BrandLoader label="Getting search ready…" />
        </div>
      </div>
    </div>
  )
}

export default function SearchPage() {
  return (
    <Suspense fallback={<SearchPageFallback />}>
      <SearchPageContent />
    </Suspense>
  )
}
