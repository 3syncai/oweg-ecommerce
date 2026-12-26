"use client";

import BrandLoader from "@/components/ui/BrandLoader";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ProductLink } from "@/components/modules/ProductLink";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Heart, HeartOff, ImageOff, Loader2, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { notifyCartAddSuccess, notifyWishlistRemoved, notifyWishlistSuccess, notifyActionError, SHOPPING_FEEDBACK_ID } from "@/lib/notifications";
import { buildLoginUrl } from "@/lib/auth-redirect";
import { useAuth } from "@/contexts/AuthProvider";
import { useToggleWishlist } from "@/hooks/useWishlistMutations";
import { useAddToCart } from "@/hooks/useCartMutations";
import { cn } from "@/lib/utils";
import ShoppingEmptyState from "@/components/shopping/ShoppingEmptyState";
import surface from "@/components/shopping/ShoppingSurface.module.css";
import styles from "./WishlistContent.module.css";

type WishlistProduct = {
  id: string;
  title?: string;
  handle?: string;
  thumbnail?: string;
  images?: { url?: string }[];
  price?: number;
  mrp?: number;
  discount?: number;
  variant_id?: string;
  variant_count?: number;
  variants?: { id?: string }[];
};

type WishlistContentProps = {
  embedded?: boolean;
};

function WishlistSkeleton() {
  return (
    <div className={styles.grid} role="status" aria-label="Loading your saved favourites">
      {[0, 1, 2].map(index => (
        <div key={index} aria-hidden="true" className={cn(styles.card, "motion-safe:animate-pulse")}>
          <div className={cn(styles.media, styles.skeletonBlock)} />
          <div className={styles.details}>
            <div className={cn(styles.skeletonBlock, "h-4 w-4/5 rounded")} />
            <div className={cn(styles.skeletonBlock, "h-4 w-2/5 rounded")} />
          </div>
          <div className={styles.actions}>
            <div className={cn(styles.skeletonBlock, "h-11 flex-1 rounded-xl")} />
            <div className={cn(styles.skeletonBlock, "h-11 w-20 rounded-xl")} />
          </div>
        </div>
      ))}
    </div>
  );
}

function WishlistImage({ src, title, priority }: { src: string; title: string; priority: boolean }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  if (failedSource === src) {
    return (
      <div className={styles.imageFallback} role="img" aria-label={`${title}: image unavailable`}>
        <ImageOff className="h-7 w-7 opacity-40" strokeWidth={1.25} />
        <span>Image unavailable</span>
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt={title}
      fill
      className={styles.productImage}
      sizes="(max-width: 639px) 112px, (max-width: 1024px) 50vw, 33vw"
      priority={priority}
      onError={() => setFailedSource(src)}
    />
  );
}

export default function WishlistContent({ embedded = false }: WishlistContentProps) {
  const { customer, initializing } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const addCart = useAddToCart();
  const wishlistWrite = useToggleWishlist();
  const currentCustomer = useRef(customer?.id);
  useLayoutEffect(() => {
    currentCustomer.current = customer?.id;
    return () => { currentCustomer.current = undefined; toast.dismiss(SHOPPING_FEEDBACK_ID); };
  }, [customer?.id]);

  const currency = useMemo(
    () =>
      new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }),
    []
  );

  const wishlistQuery = useQuery<WishlistProduct[]>({
    queryKey: ["wishlist", customer?.id],
    enabled: Boolean(customer?.id),
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 10,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retry: 1,
    placeholderData: () =>
      customer?.id
        ? queryClient.getQueryData<WishlistProduct[]>(["wishlist", customer.id]) || []
        : [],
    queryFn: async () => {
      const res = await fetch("/api/medusa/wishlist", { credentials: "include", cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Unable to load your wishlist.");
      }
      return Array.isArray(data?.products) ? (data.products as WishlistProduct[]) : [];
    },
  });

  const savedIds = new Set(Array.isArray(customer?.metadata?.wishlist) ? customer.metadata.wishlist.map(String) : []);
  const products: WishlistProduct[] = (wishlistQuery.data ?? []).filter(product => savedIds.has(product.id));
  const showSkeleton =
    Boolean(customer) &&
    (wishlistQuery.isLoading ||
      (wishlistQuery.isFetching && (!wishlistQuery.data || wishlistQuery.data.length === 0)));
  const refreshing = Boolean(customer) && wishlistQuery.isFetching && products.length > 0;
  const errorMessage =
    wishlistQuery.error instanceof Error
      ? wishlistQuery.error.message
      : wishlistQuery.error
        ? "Unable to load your wishlist."
        : null;

  const handleRemove = async (productId: string) => {
    const owner = customer?.id;
    const removedProduct = products.find(product => product.id === productId);
    try {
      const result = await wishlistWrite.mutateAsync({ productId, saved: false });
      if (!result.wishlist || currentCustomer.current !== owner) return;
      queryClient.setQueryData<WishlistProduct[]>(["wishlist", owner], (prev) => (prev || []).filter(p => p.id !== productId));
      notifyWishlistRemoved(() => {
        if (currentCustomer.current !== owner) return;
        void wishlistWrite.mutateAsync({ productId, saved: true }).then(data => {
          if (!data.wishlist || currentCustomer.current !== owner) return;
          if (removedProduct) queryClient.setQueryData<WishlistProduct[]>(["wishlist", owner], prev =>
            (prev || []).some(product => product.id === productId) ? prev : [...(prev || []), removedProduct]);
          notifyWishlistSuccess();
        }).catch(error => { if (currentCustomer.current === owner) notifyActionError("Couldn’t restore item", error instanceof Error ? error.message : "Please try again."); });
      });
    } catch (err) {
      notifyActionError("Couldn’t remove item", err instanceof Error ? err.message : "Please try again.");
    }
  };

  const handleAddToCart = async (product: WishlistProduct) => {
    if (addCart.isPending) return;
    const variantId = product?.variant_id || product?.variants?.[0]?.id;
    if (!variantId) {
      toast.error("No variant available to add to cart.");
      return;
    }
    try {
      await addCart.mutateAsync({ variant_id: variantId, quantity: 1 });
      notifyCartAddSuccess(product.title || "Item", 1, () => router.push("/cart"));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to add to cart.";
      toast.error(message);
    }
  };

  if (initializing) return <BrandLoader label="Getting your wishlist ready…" />;

  if (!customer) {
    return (
      <div className={cn(styles.page, !embedded && surface.surface)} data-wishlist-page>
        <div className={embedded ? undefined : surface.container}>
          <header className={surface.heading}>
            <h1>Wishlist</h1>
          </header>
          <section className={cn(surface.empty, styles.guestCard)} aria-labelledby="wishlist-sign-in">
            <span className={surface.icon}><Heart size={24} aria-hidden="true" /></span>
            <h2 id="wishlist-sign-in">Sign in to see your saved items</h2>
            <p>Save products you like and find them here whenever you’re ready.</p>
            <div className={styles.guestActions}>
              <Link href={buildLoginUrl(embedded ? "/account/wishlist" : "/wishlist")} className={surface.primary}>
                Sign in <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/" className={styles.shoppingLink}>Continue shopping</Link>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const emptyState = !showSkeleton && !products.length && !errorMessage;
  return (
    <div className={cn(styles.page, !embedded && surface.surface)} data-wishlist-page>
      <div className={embedded ? undefined : surface.container}>
        <header className={surface.heading}>
          <h1>Wishlist</h1>
          <div className={styles.headerActions}>
            {!showSkeleton && !errorMessage && products.length > 0 ? (
              <span className={styles.savedCount}>{products.length} saved {products.length === 1 ? "item" : "items"}</span>
            ) : null}
            {refreshing ? (
              <span className={styles.refreshing} role="status"><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />Updating…</span>
            ) : null}
            {!emptyState && !showSkeleton && products.length > 0 ? (
              <Link href="/" className={styles.shoppingLink}>Continue shopping <ArrowRight size={16} aria-hidden="true" /></Link>
            ) : null}
          </div>
        </header>

        {showSkeleton ? (
          <WishlistSkeleton />
        ) : errorMessage ? (
          <div className={styles.error}>
            <p role="alert"><AlertCircle size={18} aria-hidden="true" />{errorMessage}</p>
            <button type="button" className={styles.shoppingLink} disabled={wishlistQuery.isFetching} onClick={() => void wishlistQuery.refetch()}>
              {wishlistQuery.isFetching ? "Retrying…" : "Try again"}
            </button>
          </div>
        ) : emptyState ? (
          <ShoppingEmptyState icon={Heart} title="Your wishlist is empty" description="Select the heart on a product to save it for later." />
        ) : (
          <div className={styles.grid}>
            {products.map((product, index) => {
              const image =
                product.thumbnail ||
                (Array.isArray(product.images) && product.images.length
                  ? product.images[0]?.url
                  : undefined) ||
                "/oweg_logo.png";
              const slug = encodeURIComponent(String(product.handle || product.id));
              const href = `/productDetail/${slug}?id=${encodeURIComponent(String(product.id))}`;
              const discount =
                typeof product.discount === "number" && Number.isFinite(product.discount)
                  ? product.discount
                  : typeof product.price === "number" &&
                      typeof product.mrp === "number" &&
                      product.mrp > product.price
                    ? Math.round(((product.mrp - product.price) / product.mrp) * 100)
                    : 0;

              return (
                <article
                  key={product.id}
                  className={styles.card}
                >
                  <ProductLink
                    href={href}
                    prefetch={false}
                    className={styles.media}
                    aria-label={`View ${product.title || "product"}`}
                  >
                    <WishlistImage
                      src={image}
                      title={product.title || "Product"}
                      priority={index === 0}
                    />
                  </ProductLink>
                  <div className={styles.details}>
                    {discount > 0 && (
                        <span className={styles.discount}>
                          {discount}% off
                        </span>
                    )}
                    <ProductLink
                      href={href}
                      prefetch={false}
                      className={styles.title}
                    >
                      {product.title || "Product"}
                    </ProductLink>
                    <div className={styles.prices}>
                      {typeof product.price === "number" ? (
                        <span className={styles.price}>
                          {currency.format(product.price)}
                        </span>
                      ) : null}
                      {typeof product.mrp === "number" && product.mrp > (product.price || 0) ? (
                        <span className={styles.mrp}>
                          {currency.format(product.mrp)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className={styles.actions}>
                    {(product.variant_count ?? 1) > 1 ? (
                      <ProductLink href={href} prefetch={false} className={surface.primary}>Choose options</ProductLink>
                    ) : (
                    <button
                      type="button"
                      className={surface.primary}
                      disabled={addCart.isPending}
                      onClick={() => void handleAddToCart(product)}
                    >
                      <ShoppingCart className="h-4 w-4" />
                      <span>Add to cart</span>
                    </button>
                    )}
                    <button
                      type="button"
                      className={styles.removeButton}
                      disabled={wishlistWrite.isPending}
                      aria-busy={wishlistWrite.isPending || undefined}
                      onClick={() => void handleRemove(product.id)}
                      aria-label="Remove from wishlist"
                    >
                      <HeartOff className="h-4 w-4" />
                      <span>Remove</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
