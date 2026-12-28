'use client'

import React, { useCallback, useEffect, useState, useRef } from 'react'
import Image from 'next/image'
import { ProductThumbnail } from '@/components/modules/ProductThumbnail'
import Link from 'next/link'
import { ProductLink } from '@/components/modules/ProductLink'
import { ChevronLeft, ChevronRight, Zap, ArrowRight } from 'lucide-react'
import { ImageOff } from 'lucide-react'
import axios from 'axios'
import { useAuth } from '@/contexts/AuthProvider'
import { WishlistHeartButton } from "@/components/ui/WishlistHeartButton";
import { ProductCardQuickActions } from '@/components/modules/ProductCardQuickActions'
import { RailEdgeArrows } from '@/components/modules/RailEdgeArrows'
import styles from './FlashSaleSection.module.css'
import { flashSaleCountdown, flashSaleTimerUnits, flashSaleTitle } from '@/lib/flash-sale-display'

type FlashSaleProduct = {
  id: string
  title: string
  thumbnail?: string | null
  images?: Array<{ url: string }> | null
  variants?: Array<{
    id?: string
    prices?: Array<{
      amount: number
      currency_code: string
    }>
  }> | null
  metadata?: {
    mrp?: number
    price?: number
  }
  seller?: string
  variant_id?: string
  flash_sale_price?: number // Flash sale price in rupees
  original_price?: number // Original price in rupees
  flash_sale?: {
    expires_at: string
    time_remaining_ms: number
  }
}

export type FlashSaleData = {
  active: boolean
  flash_sale: {
    title?: string | null
    expires_at: string | null
    time_remaining_ms: number
    item_count: number
  } | null
  products: FlashSaleProduct[]
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

const FlashSaleSection: React.FC<{ showImageFallback?: boolean; inStockOnly?: boolean; view?: 'carousel' | 'all'; initialData?: FlashSaleData }> = ({ showImageFallback = false, inStockOnly = false, view = 'carousel', initialData }) => {
  const [flashSaleData, setFlashSaleData] = useState<FlashSaleData | null>(initialData ?? null)
  const [loading, setLoading] = useState(!initialData)
  const [timeRemaining, setTimeRemaining] = useState(() => flashSaleCountdown(initialData?.flash_sale?.time_remaining_ms ?? 0))
  const [failed, setFailed] = useState(false)
  const [expiredAt, setExpiredAt] = useState<string | null>(null)
  const fetching = useRef(false)
  const refreshedExpiry = useRef<string | null>(null)

  const fetchFlashSale = useCallback(async () => {
    if (fetching.current || document.visibilityState === 'hidden') return
    fetching.current = true
    try {
      const query = new URLSearchParams()
      if (inStockOnly) query.set('in_stock', '1')
      if (view === 'all') query.set('all', '1')
      const response = await axios.get(`/api/medusa/flash-sale/products${query.size ? `?${query}` : ''}`, { timeout: 20000 })
      setFailed(response.status !== 200 || response.data?.unavailable === true)
      setFlashSaleData(response.status === 200 ? response.data : { active: false, flash_sale: null, products: [] })
    } catch {
      setFailed(true)
      setFlashSaleData({ active: false, flash_sale: null, products: [] })
    } finally {
      fetching.current = false
      setLoading(false)
    }
  }, [inStockOnly, view])

  useEffect(() => {
    if (!initialData) void fetchFlashSale()
    const interval = setInterval(() => { void fetchFlashSale() }, 60000)
    const onVisible = () => { if (document.visibilityState === 'visible') void fetchFlashSale() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', onVisible) }
  }, [fetchFlashSale, initialData])

  useEffect(() => {
    if (!flashSaleData?.flash_sale?.expires_at) {
      setTimeRemaining({ days: 0, hours: 0, minutes: 0, seconds: 0 })
      return
    }
    
    const expiresAt = flashSaleData.flash_sale.expires_at
    
    const updateTimer = () => {
      const now = Date.now()
      const endTime = new Date(expiresAt).getTime()
      const remaining = Math.max(0, endTime - now)
      if (remaining > 0) {
        updateCountdown(remaining)
      } else {
        setExpiredAt(expiresAt)
        setTimeRemaining({ days: 0, hours: 0, minutes: 0, seconds: 0 })
        // One request per expiry; regular minute polling handles retries.
        if (refreshedExpiry.current !== expiresAt && document.visibilityState !== 'hidden') {
          refreshedExpiry.current = expiresAt
          void fetchFlashSale()
        }
      }
    }
    
    // Initial update
    updateTimer()
    
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [flashSaleData?.flash_sale?.expires_at, fetchFlashSale])

  const updateCountdown = (ms: number) => {
    setTimeRemaining(flashSaleCountdown(ms))
  }

  if (loading) {
    return view === 'all' ? <div className="oweg-container" role="status"><p>Loading flash sale deals…</p><div className={styles.grid} aria-hidden="true">{Array.from({length: 8}, (_, i) => <div key={i} className={styles.skeleton} />)}</div></div> : <FlashSaleSkeleton />
  }

  const saleExpired = expiredAt !== null && flashSaleData?.flash_sale?.expires_at === expiredAt
  if (!flashSaleData?.active || !flashSaleData.flash_sale || saleExpired || !flashSaleData.products?.length) {
    if (view !== 'all') return null

    return (
      <div className="oweg-container">
        <section className={styles.emptyState} aria-labelledby="flash-sale-title">
          <div className={styles.emptyArt}>
            <Image src="/images/flash-sale-empty.webp" alt="" width={480} height={480} unoptimized />
          </div>
          <div className={styles.emptyContent}>
            <h1 id="flash-sale-title"><Zap size={18} aria-hidden /> Flash Sale</h1>
            <div role={failed ? 'alert' : 'status'}>
              <h2>{failed ? 'We couldn’t load the deals' : 'No deals right now'}</h2>
              <p>{failed ? 'Please try again in a moment.' : 'Check back soon for the next flash sale, or explore OWEG Specials.'}</p>
            </div>
            <div className={styles.emptyActions}>
              {failed ? (
                <button type="button" onClick={() => void fetchFlashSale()}>Try again</button>
              ) : (
                <Link href="/specials">Explore Specials <ArrowRight size={18} aria-hidden /></Link>
              )}
              <Link href="/">Back to shopping</Link>
            </div>
          </div>
        </section>
      </div>
    )
  }

  return <FlashSaleShowcase data={flashSaleData} timeRemaining={timeRemaining} showImageFallback={showImageFallback} view={view} />
}

export function FlashSaleSkeleton() {
  return <section className="oweg-section-tight" aria-label="Loading deals" role="status"><div className="oweg-container" style={{ minHeight: 330, display: 'flex', gap: 12, overflow: 'hidden' }} aria-hidden="true">{[0,1,2,3].map(i => <div key={i} className={styles.skeleton} style={{ minWidth: i === 0 ? 280 : 200, height: 310 }} />)}</div><span className="sr-only">Loading deals</span></section>
}

/** Presentation is separate from polling so real data and preview fixtures use the same layout. */
export function FlashSaleShowcase({ data, timeRemaining, showImageFallback = false, view = 'carousel' }: {
  data: FlashSaleData;
  timeRemaining: { days: number; hours: number; minutes: number; seconds: number };
  showImageFallback?: boolean;
  view?: 'carousel' | 'all';
}) {
  const title = flashSaleTitle(data.flash_sale?.title)
  const units = flashSaleTimerUnits(timeRemaining)
  const Heading = view === 'all' ? 'h1' : 'h2'
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollByPage = (direction: -1 | 1) => {
    const node = scrollRef.current
    if (!node) return
    const amount = Math.max(200, Math.round(node.clientWidth * 0.8))
    node.scrollBy({ left: direction * amount, behavior: 'smooth' })
  }
  const cards = data.products.map(product => (
    <FlashSaleProductCard key={product.variant_id ?? product.id} product={product} showImageFallback={showImageFallback} />
  ))

  return (
    <section className={`oweg-section-tight ${view === 'all' ? styles.allDeals : ''}`} aria-label={title}>
      <div className="oweg-container">
        <div className={styles.showcase}>
          <div className={styles.promotion}>
            <div className={styles.headline}><Zap size={30} aria-hidden /><Heading>{title}</Heading></div>
            <p>Grab the best deals before time runs out!</p>
            <div className={styles.countdown} role="timer" aria-label={`${units.map(({value, label}) => `${value} ${label.toLowerCase()}`).join(', ')} remaining`}>
              {units.map(({value, label}) => (
                <div key={label}><strong>{String(value).padStart(2, '0')}</strong><span>{label}</span></div>
              ))}
            </div>
            {view === 'carousel' ? <Link className={styles.browse} href="/flash-sale" prefetch={false}>View all deals <ArrowRight size={17} aria-hidden /></Link> : <Link className={styles.browse} href="/">Back to shopping</Link>}
            {view === 'carousel' && <div className={styles.arrows}>
              <button type="button" onClick={() => scrollByPage(-1)} aria-label="Scroll flash sale left"><ChevronLeft size={18} /></button>
              <button type="button" onClick={() => scrollByPage(1)} aria-label="Scroll flash sale right"><ChevronRight size={18} /></button>
            </div>}
          </div>
          {view === 'all' ? (
            <div className={styles.grid} role="region" aria-label="All flash sale products">{cards}</div>
          ) : (
            <div className={styles.carouselRail}>
              <div ref={scrollRef} className={styles.track} role="region" aria-label="Flash Sale product carousel" tabIndex={0}>
                {cards}
              </div>
              <RailEdgeArrows trackRef={scrollRef} label="flash sale" mobileOnly />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

// Flash Sale Product Card Component (matching ProductCard design)
function FlashSaleProductCard({ product, showImageFallback }: { product: FlashSaleProduct; showImageFallback?: boolean }) {
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const { customer } = useAuth()

  // Get variant_id from product
  const variantId = product.variant_id || null

  // Defensive coercion: Postgres NUMERIC columns serialize as strings
  // ("900.00"), so `flash_sale_price` / `original_price` may arrive as
  // strings depending on upstream. We must always return real numbers,
  // otherwise `mrp > price` does a *string* comparison ("1000" < "900" by
  // first-char) and the discount badge silently reads 0%.
  const toNumber = (value: unknown): number => {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0
    if (typeof value === "string" && value.trim() !== "") {
      const n = Number(value)
      return Number.isFinite(n) ? n : 0
    }
    return 0
  }

  const getProductImage = () => {
    if (product.thumbnail) return product.thumbnail
    if (product.images && product.images.length > 0) {
      return product.images[0].url
    }
    return '/placeholder-product.png'
  }

  const price = toNumber(product.flash_sale_price ?? product.metadata?.price)
  const mrp = toNumber(product.original_price)
  const discount = mrp > price && price > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0
  const imageUrl = getProductImage()
  const productHref = `/productDetail/${encodeURIComponent(product.id)}?offer=${encodeURIComponent(variantId || "")}&deal=${price}`

  const isWishlisted = (() => {
    const list = (customer?.metadata as Record<string, unknown> | undefined)?.wishlist
    if (!Array.isArray(list)) return false
    return list.map((itemId) => String(itemId)).includes(String(product.id))
  })()


  return (
    <article className={styles.card}>
      <div className={styles.media}>
        <ProductLink href={productHref} prefetch={false} className={styles.imageLink} aria-label={product.title}>
          {showImageFallback && failedImage === imageUrl ? (
            <div className={styles.fallback} role="img" aria-label={`${product.title}: image unavailable`}><ImageOff size={26} /><span>Image unavailable</span></div>
          ) : <ProductThumbnail src={imageUrl} alt={product.title} className={styles.image} sizes="(max-width: 639px) 160px, 190px" onError={showImageFallback ? () => setFailedImage(imageUrl) : undefined} />}
        </ProductLink>
        <span className={styles.deal}>Deal</span>
        <WishlistHeartButton productId={product.id} name={product.title} size={18} saved={isWishlisted} className={styles.wishlist} />
      </div>
      <div className={styles.body}>
        <ProductLink href={productHref} prefetch={false} className={styles.title}>{product.title}</ProductLink>
        {product.seller && <small className="break-words">{product.seller}</small>}
        <div className={styles.pricing}>
          <span className={styles.price}>{inr.format(price)}</span>
          {mrp > price && <del aria-label={`Regular price ${inr.format(mrp)}`}>Was {inr.format(mrp)}</del>}
          {discount > 0 && <span className={styles.discount}>{discount}% OFF · Save {inr.format(mrp - price)}</span>}
        </div>
        <ProductCardQuickActions variantId={variantId ?? undefined} expectedFlashPrice={price} productName={product.title} isHovered={false} layout="inline" />
      </div>
    </article>
  )
}

export default FlashSaleSection
