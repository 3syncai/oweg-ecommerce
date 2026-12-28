'use client';

import React, { useState, useEffect, useRef, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { CategoryLink } from "@/components/modules/CategoryNavigation";
import Image from 'next/image';
import { ArrowUpRight, ChevronLeft, ChevronRight, MapPin, Pause, Play, UserRound } from 'lucide-react';
import styles from './HomePage.module.css';
import { useQuery } from '@tanstack/react-query';
import { ProductCard } from '@/components/modules/ProductCard';
import { RailEdgeArrows } from '@/components/modules/RailEdgeArrows';
import { useDeliveryLocation } from "@/contexts/DeliveryLocationProvider";
import { useAuth } from '@/contexts/AuthProvider';
import { normalizeBrandKey, resolveBrandLogo, getCollectionLogoUrl, getCollectionLogoScale } from '@/lib/brand-logos';
import { BrandLogoImage, brandLogoFallbackHandler } from '@/components/modules/BrandLogoImage';
import FlashSaleSection from '@/components/flash-sale/FlashSaleSection';
import HomeDiscovery from './HomeDiscovery';
import { HOME_SUBCATEGORIES } from '@/lib/home-subcategories';

// UI product type (used by carousel/cards)
type UIProduct = {
  id: string | number;
  catalog_product_id?: string;
  name: string;
  image: string;
  price: number;
  mrp: number;
  discount: number;
  limitedDeal?: boolean;
  variant_id?: string;
  variant_count?: number;
  handle?: string;
  sourceTag?: string;
  inventory_quantity?: number;
};

// Keep the space for each rail while deferring card subscriptions and image requests.
function useNearbyRail(defer: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(!defer);

  useEffect(() => {
    if (nearby || !ref.current) return;
    if (!window.IntersectionObserver) {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearby(true);
        observer.disconnect();
      }
    }, { rootMargin: '650px 0px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [nearby]);

  return { ref, nearby };
}

// Product Carousel Component
function ProductCarousel({
  title,
  products,
  sourceTag,
  href,
  loading,
  defer = false,
}: {
  title: string;
  products: UIProduct[];
  sourceTag?: string;
  href?: string;
  loading?: boolean;
  defer?: boolean;
}) {
  const { ref: scrollRef, nearby } = useNearbyRail(defer);
  const pending = loading || !nearby;

  const scroll = (direction: 'left' | 'right') => {
    const node = scrollRef.current;
    if (!node) return;
    // Page by ~80% of the visible track so cards never land half-cut.
    const scrollAmount = Math.max(200, Math.round(node.clientWidth * 0.8));
    node.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  };

  const skeletonCards = pending && Array.from({ length: products.length || 8 }).map((_, idx) => (
    <div
      key={`loader-${idx}`}
      className="oweg-rail-item oweg-surface-card overflow-hidden animate-pulse"
    >
      <div className="aspect-[1.15] bg-[var(--oweg-surface-subtle)]" />
      <div className={styles.cardPlaceholder}>
        <div className="h-3.5 w-2/3 bg-gray-200 rounded" />
        <div className="h-3 w-1/2 bg-gray-200 rounded" />
        <div className="h-4 w-full bg-gray-200 rounded" />
      </div>
    </div>
  ));

  return (
    <section className="oweg-section-tight">
      <div className="oweg-container">
        <div className="oweg-section-head">
          <div className="min-w-0">
            <p className={styles.eyebrow}>{title === 'Popular picks' ? 'Worth a look' : 'Discover more'}</p>
            <h2 className="oweg-title">{title}</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {href && <CategoryLink href={href} prefetch={false} className={styles.viewAll}>View all <ArrowUpRight size={14} /></CategoryLink>}
            <button
              type="button"
              onClick={() => scroll('left')}
              className={`oweg-rail-btn ${styles.productDesktopArrow}`}
              aria-label={`Scroll ${title} left`}
            >
              <ChevronLeft className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={() => scroll('right')}
              className={`oweg-rail-btn ${styles.productDesktopArrow}`}
              aria-label={`Scroll ${title} right`}
            >
              <ChevronRight className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>
        <div className={styles.productRail}>
          <div
            ref={scrollRef}
            className="oweg-rail oweg-rail-bleed scrollbar-hidden"
            role="region"
            aria-label={`${title} product carousel`}
            aria-busy={pending}
          >
            {pending
              ? skeletonCards
              : [...products]
                  .sort((a, b) => {
                    // Sort in-stock products first, out-of-stock last
                    const aInStock = typeof a.inventory_quantity === 'number' && a.inventory_quantity > 0;
                    const bInStock = typeof b.inventory_quantity === 'number' && b.inventory_quantity > 0;
                    if (aInStock && !bInStock) return -1;
                    if (!aInStock && bInStock) return 1;
                    return 0;
                  })
                  .map((product) => (
                    <div key={product.id} className="oweg-rail-item">
                      <ProductCard
                        id={product.id}
                        name={product.name}
                        image={product.image}
                        price={product.price}
                        mrp={product.mrp}
                        discount={product.discount}
                        limitedDeal={product.limitedDeal}
                        variant_id={product.variant_id}
                        variant_count={product.variant_count}
                        handle={product.handle}
                        sourceTag={sourceTag}
                        inventory_quantity={product.inventory_quantity}
                        showImageFallback
                        prefetch={false}
                      />
                    </div>
                  ))}
          </div>
          {!pending && <RailEdgeArrows trackRef={scrollRef} label={title} mobileOnly />}
        </div>
      </div>
    </section>
  );
}

// Hero Banner Component
const HERO_ARTWORK_DIRECTORY = '/main-banners/category-carousel-v1';
const HERO_SLIDES = [
  { artwork: 'home-appliances', href: '/c/home-appliances', label: 'Explore Home Appliances' },
  { artwork: 'kitchen-appliances', href: '/c/kitchen-appliances', label: 'Explore Kitchen Appliances' },
  { artwork: 'beauty-personal-care', href: '/c/beauty-%26-personal-care', label: 'Explore Beauty & Personal Care' },
  { artwork: 'toys-games', href: '/c/toys-%26-games', label: 'Explore Toys & Games' },
  { artwork: 'stationery', href: '/c/stationery', label: 'Explore Stationery' },
  { artwork: 'home-utilities', href: '/c/home-appliances/home-utilities', label: 'Explore Home Utilities' },
].map(({ artwork, href, label }) => ({
  src: `${HERO_ARTWORK_DIRECTORY}/${artwork}-desktop.webp`,
  mobileSrc: `${HERO_ARTWORK_DIRECTORY}/${artwork}-mobile.webp`,
  href,
  label,
}));

/**
 * Full-width banner that keeps the artwork's own aspect ratio, so images are
 * never stretched or letterboxed at any breakpoint.
 */
function BannerTile({
  src,
  href,
  onClick,
  alt,
  priority = false,
  ratio = '3.28',
  sizes = '100vw',
  className = '',
}: {
  src: string;
  alt: string;
  priority?: boolean;
  ratio?: string;
  sizes?: string;
  className?: string;
} & (
  | { href: string; onClick?: never }
  | { href?: never; onClick: () => void }
)) {
  const tileClass = `oweg-media group block w-full ${className}`;
  const image = (
    <Image
      src={src}
      alt={alt}
      fill
      className="object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.035]"
      sizes={sizes}
      priority={priority}
    />
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={`${alt} — scroll to top`}
        className={`${tileClass} cursor-pointer`} style={{ aspectRatio: ratio }}>
        {image}
      </button>
    );
  }

  return (
    <CategoryLink
      href={href}
      prefetch={false}
      aria-label={alt}
      className={tileClass}
      style={{ aspectRatio: ratio }}
    >
      {image}
    </CategoryLink>
  );
}

function HeroDot({
  active,
  index,
  onSelect,
}: {
  active: boolean;
  index: number;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Go to slide ${index + 1}`}
      aria-current={active ? 'true' : undefined}
      className="group/dot flex h-11 items-center justify-center px-1.5"
    >
      <span
        className={`h-1.5 rounded-full transition-all duration-300 ${
          active
            ? 'w-7 bg-[var(--oweg-green)]'
            : 'w-1.5 bg-[var(--oweg-border-strong)] group-hover/dot:bg-[var(--oweg-green-light)]'
        }`}
      />
    </button>
  );
}

function HeroBanner() {
  const [currentSlide, setCurrentSlide] = useState(0);
  const [firstSlideLoaded, setFirstSlideLoaded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchDelta, setTouchDelta] = useState(0);

  useEffect(() => {
    if (isHovered || isPaused || isFocused || reducedMotion || touchStart !== null) return;
    const timer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [isHovered, isPaused, isFocused, reducedMotion, touchStart]);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  const prev = () =>
    setCurrentSlide((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  const next = () =>
    setCurrentSlide((prev) => (prev + 1) % HERO_SLIDES.length);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    setTouchStart(e.touches[0].clientX);
    setTouchDelta(0);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStart === null) return;
    setTouchDelta(e.touches[0].clientX - touchStart);
  };

  const handleTouchEnd = () => {
    if (touchStart === null) return;
    if (Math.abs(touchDelta) > 60) {
      if (touchDelta > 0) {
        prev();
      } else {
        next();
      }
    }
    setTouchStart(null);
    setTouchDelta(0);
  };


  return (
    <section
      className={`${styles.hero} relative w-full`}
      aria-roledescription="carousel"
      aria-label="Featured offers"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(false);
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Each viewport uses its own WebP composition within the same responsive stage. */}
      <div className={`${styles.heroStage} relative w-full`}>
        {HERO_SLIDES.map((slide, idx) => {
          const dist = Math.min(
            Math.abs(idx - currentSlide),
            HERO_SLIDES.length - Math.abs(idx - currentSlide)
          );
          const isActive = idx === currentSlide;
          if (dist > 1 || (!firstSlideLoaded && !isActive)) return null;
          return (
            <div
              key={slide.src}
              className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                isActive ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
              }`}
              aria-hidden={!isActive}
            >
              <CategoryLink href={slide.href} prefetch={false} aria-label={slide.label} tabIndex={isActive ? 0 : -1} className="absolute inset-0 block">
                <picture>
                  <source media="(max-width: 767px)" srcSet={slide.mobileSrc} />
                  <Image
                    src={slide.src}
                    alt={slide.label}
                    fill
                    unoptimized
                    loading={isActive ? 'eager' : 'lazy'}
                    fetchPriority={isActive ? 'high' : 'low'}
                    onLoad={isActive ? () => setFirstSlideLoaded(true) : undefined}
                    onError={isActive ? () => setFirstSlideLoaded(true) : undefined}
                    className="object-contain object-top"
                    sizes="100vw"
                  />
                </picture>
              </CategoryLink>
            </div>
          );
        })}

      </div>

      <button type="button" onClick={prev} className={`${styles.heroArrow} ${styles.heroPrevious}`} aria-label="Previous slide">
        <ChevronLeft size={20} aria-hidden />
      </button>
      <button type="button" onClick={next} className={`${styles.heroArrow} ${styles.heroNext}`} aria-label="Next slide">
        <ChevronRight size={20} aria-hidden />
      </button>
      <div className={styles.heroDots}>
        {HERO_SLIDES.map((slide, idx) => (
          <HeroDot key={slide.src} active={currentSlide === idx} index={idx} onSelect={() => setCurrentSlide(idx)} />
        ))}
      </div>
      <button type="button" className={styles.pauseButton} onClick={() => setIsPaused((paused) => !paused)} aria-label={isPaused ? 'Resume offer slideshow' : 'Pause offer slideshow'} aria-pressed={isPaused}>
        {isPaused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
      </button>
    </section>
  );
}

// Promo Banners Component
function PromoBanners() {
  const banners = [
    {
      image: '/page-banners/ovens-915x380.webp',
      href: '/c/kitchen-appliances/kitchen-appliances-electric-ovens',
      alt: 'Shop electric ovens',
    },
    {
      image: '/page-banners/knife-sets-915x380.webp',
      href: '/c/kitchen-appliances/kitchen-appliances-knife-sets',
      alt: 'Shop knife sets',
    },
    {
      image: '/page-banners/hand-blender-915x380.webp',
      href: '/c/kitchen-appliances/kitchen-appliances-hand-blenders',
      alt: 'Shop hand blenders',
    },
    {
      image: '/page-banners/inductions-cooktops-915x380.webp',
      href: '/c/kitchen-appliances/kitchen-appliances-inductions-cooktops',
      alt: 'Shop inductions and cooktops',
    },
  ];

  return (
    <section className="oweg-section-tight">
      <div className="oweg-container">
        <div className="oweg-section-head">
          <div>
            <p className={styles.eyebrow}>Elevate your everyday</p>
            <h2 className="oweg-title">Everything Your Kitchen Deserves</h2>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {banners.map((banner) => (
            <BannerTile
              key={banner.href}
              src={banner.image}
              href={banner.href}
              alt={banner.alt}
              ratio="915 / 380"
              sizes="(min-width: 1024px) 25vw, 50vw"
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function CategoryStrip() {
  const trackRef = useRef<HTMLDivElement>(null);

  return (
    <section id="home-categories" className={`oweg-section-tight ${styles.categories}`}>
      <div className="oweg-container">
        <div className="oweg-section-head">
          <div className="min-w-0">
            <h2 className="oweg-title">Shop by Sub-Category</h2>
          </div>
        </div>
        <div className={styles.categoryRail}>
          <div ref={trackRef} className={styles.categoryGrid} role="region" aria-label="Shop subcategories" tabIndex={0}>
            {HOME_SUBCATEGORIES.map((cat) => (
              <CategoryLink
                key={cat.href}
                href={cat.href}
                prefetch={false}
                className={`group ${styles.categoryTile}`}
              >
                <span className={styles.categoryPhoto}>
                  {/* Keep the photo separate so the visible label can scale independently. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/subcategory-banners/responsive/${cat.artwork}-160.webp`}
                    srcSet={[160, 240, 320].map(width => `/subcategory-banners/responsive/${cat.artwork}-${width}.webp ${width}w`).join(', ')}
                    alt="" width={240} height={320} loading="lazy" decoding="async"
                    sizes="clamp(96px, 8.3vw, 114px)" className={styles.categoryArtwork} />
                </span>
                <span className={styles.categoryLabel}>
                  <Image src={`/icons/catalog/${cat.icon}.svg`} alt="" width={24} height={24} className={styles.categoryIcon} />
                  <span>{cat.title}</span>
                </span>
              </CategoryLink>
            ))}
          </div>
          <RailEdgeArrows trackRef={trackRef} label="subcategories" />
        </div>
      </div>
    </section>
  );
}

type FeedSectionPayload = {
  key: string;
  title: string;
  handle?: string;
  href?: string;
  products: UIProduct[];
  sourceTag: string;
};

type HomeFeedPayload = {
  sections: FeedSectionPayload[];
  spotlight: FeedSectionPayload | null;
  popular: FeedSectionPayload | null;
  meta?: { categoriesTried: number; categoriesWithProducts: number; totalProducts: number };
};

const subscribeToHydration = () => () => {};

export default function HomePage({
  initialFeed,
  sectionsOnly = false,
}: {
  initialFeed?: HomeFeedPayload;
  sectionsOnly?: boolean;
}) {
  const { customer } = useAuth();
  const { pincode, choosePincode } = useDeliveryLocation();
  // The location provider can restore storage before this streamed section hydrates.
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const showPincodePrompt = !hydrated || !pincode;
  const showSignInPrompt = !hydrated || !customer;
  const [placeLoading, setPlaceLoading] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const { ref: brandRailRef, nearby: brandsNearby } = useNearbyRail(true);

  const homeFeedQuery = useQuery({
    queryKey: ['home-feed'],
    queryFn: async (): Promise<HomeFeedPayload> => {
      const res = await fetch('/api/home/feed');
      if (!res.ok) throw new Error('Unable to load home feed');
      return res.json();
    },
    ...(initialFeed ? { initialData: initialFeed } : {}),
    staleTime: 1000 * 60 * 2,
  });

  const autoSections = useMemo(() => {
    const feed = homeFeedQuery.data;
    if (!feed) return [] as Array<{
      title: string;
      products: UIProduct[];
      loading: boolean;
      sourceTag?: string;
      href?: string;
      key: string;
    }>;

    const rows: Array<{
      title: string;
      products: UIProduct[];
      loading: boolean;
      sourceTag?: string;
      href?: string;
      key: string;
    }> = [];

    if (feed.popular?.products?.length) {
      rows.push({
        key: feed.popular.key || 'popular-picks',
        title: feed.popular.title,
        products: feed.popular.products,
        loading: false,
        sourceTag: feed.popular.sourceTag,
      });
    }

    for (const section of feed.sections || []) {
      if (!section?.products?.length) continue;
      rows.push({
        key: section.key || section.title,
        title: section.title,
        products: section.products,
        loading: false,
        sourceTag: section.sourceTag,
        href: section.href,
      });
    }

    return rows;
  }, [homeFeedQuery.data]);

  const sectionsToRender = useMemo(() => {
    const seen = new Set<string>();
    const merged: typeof autoSections = [];


    const push = (section: (typeof autoSections)[number]) => {
      const key = (section.key || section.title || '').toLowerCase();
      if (!key || seen.has(key)) return;
      if (!section.loading && !(section.products?.length > 0)) return;
      seen.add(key);
      const seenProducts = new Set<string>();
      const products = section.products.filter(product => {
        const id = product.catalog_product_id || String(product.id);
        if (!(Number(product.inventory_quantity) > 0) || seenProducts.has(id)) return false;
        seenProducts.add(id);
        return true;
      });
      if (section.loading || products.length) merged.push({ ...section, products });
    };

    autoSections.forEach(push);

    if (merged.length === 0 && homeFeedQuery.isLoading) {
      return [
        {
          key: 'loading-1',
          title: 'Popular picks',
          products: [],
          loading: true,
        },
        {
          key: 'loading-2',
          title: 'Loading products',
          products: [],
          loading: true,
        },
        {
          key: 'loading-3',
          title: 'More to explore',
          products: [],
          loading: true,
        },
      ];
    }

    return merged;
  }, [autoSections, homeFeedQuery.isLoading]);

  const spotlightSection = useMemo(() => {
    const section = homeFeedQuery.data?.spotlight;
    if (!section) return null;
    const products = section.products.filter(product => Number(product.inventory_quantity) > 0);
    return products.length ? { ...section, products } : null;
  }, [homeFeedQuery.data?.spotlight]);

  const discoveryExcludedIds = useMemo(() => Array.from(new Set([
    ...sectionsToRender.flatMap(section => section.products),
    ...(spotlightSection?.products || []),
  ].map(product => product.catalog_product_id || String(product.id)))), [sectionsToRender, spotlightSection]);

  const brandCollectionsQuery = useQuery({
    queryKey: ['home-featured-brands'],
    enabled: brandsNearby,
    queryFn: async () => {
      const res = await fetch('/api/medusa/featured-brands', { cache: 'no-store' });
      if (!res.ok) throw new Error('Unable to load featured brands');
      const data = await res.json();
      return (data.collections || []) as Array<{
        id: string;
        title?: string;
        handle?: string;
        metadata?: Record<string, unknown> | null;
      }>;
    },
    staleTime: 1000 * 60,
  });
  const brandCollections = brandCollectionsQuery.data ?? [];
  const brandsPending = brandCollectionsQuery.isPending;

  const loading =
    sectionsToRender.some((section) => section.loading) ||
    homeFeedQuery.isLoading;
  const feedError = homeFeedQuery.error;
  const errorMessage =
    feedError instanceof Error
      ? feedError.message
      : feedError
        ? 'Unable to load products'
        : null;
  const displayError = errorMessage;

  const fetchPlaceName = async (pin: string) => {
    try {
      setPlaceLoading(true);
      const res = await fetch(`/api/pincode/${encodeURIComponent(pin)}`);
      if (!res.ok) return null;
      const data = (await res.json()) as { place?: string | null };
      const place = typeof data?.place === "string" && data.place.trim() ? data.place.trim() : null;
      return place;
    } catch {
      return null;
    } finally {
      setPlaceLoading(false);
    }
  };

  const handlePinSubmit = async () => {
    const trimmed = pinInput.trim();
    if (!/^[1-9]\d{5}$/.test(trimmed)) {
      setPinError('Enter a valid six-digit pincode.');
      return;
    }
    setPinError('');
    const place = await fetchPlaceName(trimmed);
    if (place) choosePincode(trimmed, place);
    else setPinError('Could not look up that pincode. Please try again.');
  };

  const Content = sectionsOnly ? 'div' : 'main';
  return (
    <div className={`oweg-page min-h-screen ${styles.home}`}>
      <Content className={`w-full pb-8 ${styles.content}`}>
        {!sectionsOnly && <><h1 className="sr-only">Good finds. Everyday living.</h1><HeroBanner /><CategoryStrip /><FlashSaleSection showImageFallback inStockOnly /></>}

        <section className="oweg-section-tight">
          <div className={`oweg-container ${styles.pageBannerPair}`}>
            <BannerTile
              src="/page-banners/appliances-wide-v3.webp"
              href="/c/kitchen-appliances"
              alt="Up to 80% off selected appliances — shop kitchen appliances"
              ratio="1600 / 537"
              sizes="(min-width: 640px) 50vw, 100vw"
            />
            <BannerTile
              src="/page-banners/coupon-wide-v3.webp"
              onClick={() => window.scrollTo({ top: 0, left: 0 })}
              alt="Use OWEG10 on your first purchase"
              ratio="1600 / 537"
              sizes="(min-width: 640px) 50vw, 100vw"
            />
          </div>
        </section>

        {(showPincodePrompt || showSignInPrompt) && (
          <section className="oweg-section-tight">
            <div className="oweg-container grid gap-3 sm:gap-4 md:grid-cols-2">
              {showPincodePrompt ? (
                <div className={`oweg-surface-card p-4 sm:p-5 ${styles.deliveryCard}`}>
                  <p className="text-sm font-semibold text-[var(--oweg-ink)]">
                    Share your pincode for faster delivery by local sellers
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <div className="relative flex-1">
                      <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--oweg-green)]" />
                      <input
                        aria-label="Delivery pincode"
                        type="text"
                        inputMode="numeric"
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        className="oweg-tap w-full rounded-xl border border-[var(--oweg-border-strong)] bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-[var(--oweg-green)] focus:ring-2 focus:ring-[var(--oweg-green)]/25"
                        placeholder="Enter pincode"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handlePinSubmit}
                      disabled={placeLoading}
                      className={`oweg-tap ${styles.primaryLink}`}
                    >
                      Submit
                    </button>
                  </div>
                  {placeLoading ? (
                    <p role="status" className="mt-2 text-xs text-[var(--oweg-ink-muted)]">Looking up your area…</p>
                  ) : pinError ? <p role="alert" className="mt-2 text-xs text-red-700">{pinError}</p> : null}
                </div>
              ) : null}

              {showSignInPrompt && (
                <div className="oweg-surface-card flex items-center gap-3 p-4 sm:gap-4 sm:p-5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--oweg-green)] text-white">
                    <UserRound className="h-6 w-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[var(--oweg-ink)] sm:text-base">Make yourself at home</p>
                    <p className="oweg-subtle line-clamp-2">Sign in for member pricing and faster checkout.</p>
                  </div>
                  <Link
                    href="/login"
                    prefetch={false}
                    className={`oweg-tap ${styles.primaryLink}`}
                  >
                    Sign in
                  </Link>
                </div>
              )}
            </div>
          </section>
        )}


        {!loading && displayError && (
          <div className="oweg-container py-4 text-sm" role="status">
            <p>Products are temporarily unavailable.</p>
            <button type="button" className="mt-2 min-h-11 underline" disabled={homeFeedQuery.isFetching} onClick={() => void homeFeedQuery.refetch()}>Try again</button>
          </div>
        )}

        {sectionsToRender.map((section, idx) => (
          <React.Fragment key={`${section.key || section.title}-${idx}`}>
            <ProductCarousel
              title={section.title}
              products={section.products}
              sourceTag={section.sourceTag}
              href={section.href}
              loading={section.loading}
              defer={idx > 0}
            />
            {idx === 1 && <PromoBanners />}
            {idx === 3 && (
              <section className="oweg-section-tight">
                <div className={`oweg-container ${styles.giftingRow}`}>
                  <BannerTile
                    src="/page-banners/fans-wide-v3.webp"
                    href="/c/ceiling-fans"
                    alt="Shop ceiling fans"
                    ratio="1600 / 537"
                    sizes="(min-width: 640px) 50vw, 100vw"
                  />
                  <BannerTile
                    src="/page-banners/gifting-wide-v3.webp"
                    href="/c/kitchen-appliances"
                    alt="Gifting items — explore kitchen appliances and gift ideas"
                    ratio="1600 / 537"
                    sizes="(min-width: 640px) 50vw, 100vw"
                  />
                </div>
              </section>
            )}
          </React.Fragment>
        ))}

        {sectionsToRender.length <= 1 && <PromoBanners />}



        {spotlightSection ? (
          <ProductCarousel
            title={spotlightSection.title}
            products={spotlightSection.products}
            sourceTag={spotlightSection.sourceTag}
            href={spotlightSection.href}
            defer
          />
        ) : null}

        {(brandsPending || brandCollections.length > 0) && (
          <section className={`oweg-section-tight ${styles.brands}`}>
            <div className="oweg-container">
              <div className="oweg-section-head">
                <div className="min-w-0">
                  <h2 className="oweg-title">Top brands we carry</h2>
                  <p className="oweg-subtle mt-1">Familiar names. Fresh possibilities.</p>
                </div>
              </div>
              <div className={styles.productRail}>
                <div ref={brandRailRef} className="oweg-rail oweg-rail-bleed scrollbar-hidden" role="region" aria-label="Top brands" aria-busy={brandsPending}>
                  {brandsPending ? Array.from({ length: 8 }, (_, idx) => (
                    <div
                      key={idx}
                      className="h-24 w-[150px] animate-pulse rounded-[var(--oweg-radius-lg)] border border-[var(--oweg-border)] bg-[var(--oweg-surface-subtle)] sm:w-[170px]"
                    />
                  )) : brandCollections.map((brand) => {
                    const logo = resolveBrandLogo({
                      title: brand.title,
                      handle: brand.handle,
                      logoUrl: getCollectionLogoUrl(brand.metadata),
                      logoScale: getCollectionLogoScale(brand.metadata),
                    });
                    const slug = brand.handle || normalizeBrandKey(brand.title) || brand.id;
                    return (
                      <Link
                        key={brand.id}
                        href={`/brands/${encodeURIComponent(slug)}?from=home`}
                        prefetch={false}
                        className="oweg-surface-card group flex h-24 w-[150px] items-center justify-center overflow-hidden px-3 py-2 transition hover:-translate-y-1 hover:shadow-[var(--oweg-shadow-md)] sm:w-[170px]"
                      >
                        <BrandLogoImage
                          src={logo.src}
                          alt={brand.title || 'Brand logo'}
                          scale={logo.scale}
                          maxWidth={136}
                          maxHeight={64}
                          parentMaxWidth={144}
                          parentMaxHeight={72}
                          onError={brandLogoFallbackHandler}
                        />
                      </Link>
                    );
                  })}
                </div>
                {!brandsPending && <RailEdgeArrows trackRef={brandRailRef} label="top brands" mobileOnly />}
              </div>
            </div>
          </section>
        )}

        <HomeDiscovery excludeIds={discoveryExcludedIds} />

        {loading && (
          <div className="oweg-container py-3">
            <div className="h-14 w-full animate-pulse rounded-[var(--oweg-radius-lg)] bg-gradient-to-r from-gray-100 via-gray-50 to-gray-100" />
          </div>
        )}
      </Content>
    </div>
  );
}


// Client interactivity for hero/categories never waits for the product feed.
export function HomeShell() {
  return (
    <section className={styles.home} aria-label="Storefront highlights">
      <HeroBanner />
      <CategoryStrip />
    </section>
  );
}
export function HomeFeedSkeleton() {
  return <div className="oweg-container" role="status" aria-label="Loading products" style={{ minHeight: 420 }}><ProductCarousel title="Popular picks" products={[]} loading /></div>;
}
