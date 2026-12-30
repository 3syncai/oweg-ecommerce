"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { ChevronDown, Loader2 } from "lucide-react"
import { ProductCard } from "@/components/modules/ProductCard"
import type { HomeDiscoveryPage } from "@/lib/home-discovery"
import type { HomeProduct } from "@/lib/home-products"
import styles from "./HomePage.module.css"
import { DISCOVERY_PAGE_SIZE, nextDiscoveryOffset } from "@/lib/home-discovery-rows"

const ROWS_PER_BATCH = 10

function eligibleProducts(pages: HomeDiscoveryPage[], excludeIds: string[]) {
  const seen = new Set(excludeIds)
  return pages.flatMap(page => page.products).filter((product: HomeProduct) => {
    const key = product.catalog_product_id || String(product.id)
    if (seen.has(key) || !(Number(product.inventory_quantity) > 0)) return false
    seen.add(key)
    return true
  })
}

export default function HomeDiscovery({ excludeIds }: { excludeIds: string[] }) {
  const anchor = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(2)
  const [batches, setBatches] = useState(1)
  const [waiting, setWaiting] = useState(false)
  const reveal = useRef<{ index: number; keyboard: boolean } | null>(null)
  const [autoPaused, setAutoPaused] = useState(false)
  const fillBudget = useRef({ target: 0, count: 0, attempts: 0 })
  const [nearby, setNearby] = useState(false)
  useEffect(() => {
    const node = grid.current
    if (!node) return
    const measure = () => {
      const count = getComputedStyle(node).gridTemplateColumns.split(/\s+/).filter(Boolean).length
      setColumns(Math.max(1, count))
      const height = node.firstElementChild?.getBoundingClientRect().height
      if (height) node.style.setProperty("--peek-height", `${height / 2}px`)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!anchor.current) return
    if (!("IntersectionObserver" in window)) { setNearby(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNearby(true); observer.disconnect() }
    }, { rootMargin: "500px" })
    observer.observe(anchor.current)
    return () => observer.disconnect()
  }, [])
  const batchSize = columns * ROWS_PER_BATCH
  const limit = batches * batchSize
  const nextLimit = limit + batchSize
  // Keep the following batch in the query cache without mounting its cards or images.
  const target = nextLimit + batchSize
  const query = useInfiniteQuery({
    queryKey: ["home-discovery"],
    initialPageParam: { offset: 0, limit: DISCOVERY_PAGE_SIZE },
    enabled: nearby,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ pageParam, signal }): Promise<HomeDiscoveryPage> => {
      const response = await fetch(`/api/home/discovery?offset=${pageParam.offset}&limit=${pageParam.limit}`, { signal })
      if (!response.ok) throw new Error("More products couldn’t load. Please try again.")
      return response.json()
    },
    getNextPageParam: (page, pages, current) => {
      const offset = nextDiscoveryOffset(page.nextOffset, current.offset)
      if (offset === undefined) return undefined
      const remaining = target - eligibleProducts(pages, excludeIds).length
      return { offset, limit: Math.min(DISCOVERY_PAGE_SIZE, Math.max(1, remaining)) }
    },
  })
  const { hasNextPage, isFetching, isError, fetchNextPage } = query
  const pageCount = query.data?.pages.length || 0
  const products = useMemo(() => eligibleProducts(query.data?.pages ?? [], excludeIds), [excludeIds, query.data])
  const hasMore = products.length > limit || hasNextPage
  const needsFill = hasNextPage && products.length < target
  const nextReady = !hasNextPage || products.length >= nextLimit
  useEffect(() => {
    if (fillBudget.current.target !== target || fillBudget.current.count !== products.length) {
      fillBudget.current = { target, count: products.length, attempts: 0 }
    }
    if (!nearby || !needsFill || isFetching || isError || autoPaused) return
    // Bound automatic scans when several pages contain only excluded products.
    if (fillBudget.current.attempts >= 4) { setAutoPaused(true); return }
    fillBudget.current.attempts++
    void fetchNextPage({ cancelRefetch: false })
  }, [nearby, needsFill, isFetching, isError, autoPaused, fetchNextPage, pageCount, target, products.length])
  useEffect(() => {
    if (!waiting || (!nextReady && !isError && !autoPaused)) return
    setWaiting(false)
    if (products.length > limit) setBatches(value => value + 1)
    else reveal.current = null
  }, [waiting, nextReady, isError, autoPaused, products.length, limit])
  useLayoutEffect(() => {
    const next = reveal.current
    if (!next || next.index >= limit) return
    reveal.current = null
    const first = grid.current?.children[next.index]
    if (next.keyboard) first?.querySelector("a")?.focus({ preventScroll: true })
    first?.scrollIntoView?.({ block: "nearest" })
  }, [limit])

  function loadMore(keyboard: boolean) {
    reveal.current = { index: limit, keyboard }
    if (products.length > limit) {
      if (nextReady || isError || autoPaused) {
        setBatches(value => value + 1)
        return
      }
    }
    if (isError && !query.data) {
      reveal.current = null
      void query.refetch()
      return
    }
    fillBudget.current.attempts = 0
    setAutoPaused(false)
    if (isError) void fetchNextPage({ cancelRefetch: false })
    setWaiting(true)
  }
  const showingSkeletons = !nearby || query.isPending || (!products.length && needsFill && !isError && !autoPaused)
  const loadingMore = waiting || (isFetching && !products.length)
  if (query.data && !products.length && !query.hasNextPage && !query.isError) return null
  return <section ref={anchor} className="oweg-section-tight" aria-label="More products to explore">
    <div className="oweg-container">
      <div className="oweg-section-head">
        <div><p className={styles.eyebrow}>Keep discovering</p><h2 className="oweg-title">More to explore</h2>
          <p className="oweg-subtle mt-2">More finds for your home, your routine and you.</p></div>
      </div>
      <div ref={grid} className={styles.discoveryGrid} aria-busy={showingSkeletons || waiting}>
        {products.slice(0, nextLimit).map((product, index) => (
          <div key={product.catalog_product_id || product.id} inert={index >= limit}
            className={index < limit ? undefined : index < limit + columns ? styles.discoveryPeek : styles.discoveryBuffer}>
            <ProductCard {...product} sourceTag="home:discover" showImageFallback prefetch={false} warmImage={index >= limit} />
          </div>
        ))}
        {showingSkeletons && Array.from({ length: columns * 2 }, (_, index) => <div key={`skeleton-${index}`} className={styles.discoverySkeleton} aria-hidden="true">
          <div className={styles.skeletonImage} /><div className={styles.skeletonBody}><span /><span /><span /><span /></div>
        </div>)}
      </div>
      {!showingSkeletons && (hasMore || isError) && <div className={styles.discoveryActions}>
        {isError && !products.length && <p role="alert" className="text-sm text-red-700">More products couldn’t load.</p>}
        <button type="button" className={styles.loadMore} disabled={loadingMore} onClick={event => loadMore(event.detail === 0)}>
          {loadingMore ? "Loading…" : isError && products.length <= limit ? "Try again" : "Load more"}
          {loadingMore ? <Loader2 size={17} className="motion-safe:animate-spin" aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
        </button>
      </div>}
    </div>
  </section>
}
