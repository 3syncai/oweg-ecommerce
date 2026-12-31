"use client";

import React from "react";
import navStyles from "./HeaderNavigation.module.css";
import MobileShopMenu from "./MobileShopMenu";
import { compareCategoryRank } from "@/lib/category-rank";
import { getCategoryHref, getChildCategoryHref } from "@/lib/sitemap-paths";
import { createPortal } from "react-dom";
import {
  Search,
  Menu,
  ChevronDown,
  ChevronRight,
  User,
  Pencil,
  Tag,
  Truck,
  PackageCheck,
  CircleHelp,
} from "lucide-react";
// import UserIcon from "@/components/ui/icons/UserIcon";
import OrderIcon from "@/components/ui/icons/OrderIcon";
import CartIcon from "@/components/ui/icons/CartIcon";
import LocationIcon from "@/components/ui/icons/LocationIcon";
import CategoryIcon from "@/components/ui/icons/CategoryIcon";
import CategoryIconTile from "@/components/ui/icons/CategoryIconTile";
import CategoryMegaMenu from "@/components/modules/CategoryMegaMenu";
import {
  prefetchMegaMenuBanners,
  prefetchMegaMenuBannersForCategories,
} from "@/lib/mega-menu-banner-cache";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MedusaCategory } from "@/lib/medusa";
import Link from "next/link";
import { CategoryLink } from "@/components/modules/CategoryNavigation";
import Image from "next/image";
import { useRouter, usePathname } from "next/navigation";
import { useCartSummary } from "@/contexts/CartProvider";
import { useCart } from "@/hooks/useCart";
import { extractCartItems } from "@/lib/cart-helpers";
import { useAuth } from "@/contexts/AuthProvider";
import { toast } from "sonner";
import AccountDropdown from "@/components/modules/AccountDropdown";
import GuestAccountDropdown from "@/components/modules/GuestAccountDropdown";
import LogoutConfirmModal from "@/components/account/LogoutConfirmModal";
import NotificationBell from "@/components/account/NotificationBell";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import PincodeModal from "@/components/PincodeModal";
import SavedDeliveryAddresses from "./SavedDeliveryAddresses";
import { useDeliveryLocation } from "@/contexts/DeliveryLocationProvider";
import { useStoreCategories } from "@/hooks/useStoreCategories";
import WalletBalance from "@/components/wallet/WalletBalance";
import { FREE_SHIPPING_THRESHOLD_RUPEES } from "@/lib/shipping-rules";

type NavCategory = {
  id: string;
  title: string;
  handle?: string;
  children: NavCategory[];
};

type InternalCategory = {
  id: string;
  title: string;
  handle?: string;
  parentId: string | null;
  children: InternalCategory[];
  rank?: number;
};

const normalizeCategoryTitle = (cat: MedusaCategory) =>
  (cat.title || cat.name || "Category").toString();

const buildNavCategories = (categories: MedusaCategory[]) => {
  const nodes = new Map<string, InternalCategory>();

  categories.forEach((cat) => {
    if (!cat?.id) return;
    const parentId =
      (cat.parent_category_id as string | null | undefined) ??
      ((cat.parent_category as { id?: string | null } | undefined)?.id ?? null);
    nodes.set(cat.id, {
      id: cat.id,
      title: normalizeCategoryTitle(cat),
      handle: cat.handle || undefined,
      parentId: parentId || null,
      children: [],
      rank: typeof cat.rank === "number" ? cat.rank : undefined,
    });
  });

  categories.forEach((cat) => {
    const children = (cat.category_children as MedusaCategory[] | undefined) || [];
    children.forEach((child) => {
      if (!child?.id) return;
      if (!nodes.has(child.id)) {
        nodes.set(child.id, {
          id: child.id,
          title: normalizeCategoryTitle(child),
          handle: child.handle || undefined,
          parentId: cat.id || null,
          children: [],
          rank: typeof child.rank === "number" ? child.rank : undefined,
        });
      } else {
        const target = nodes.get(child.id)!;
        target.parentId = target.parentId || cat.id || null;
        target.title = target.title || normalizeCategoryTitle(child);
        target.handle = target.handle || child.handle || undefined;
        if (target.rank === undefined && typeof child.rank === "number") {
          target.rank = child.rank;
        }
      }
    });
  });

  nodes.forEach((node) => {
    if (node.parentId && nodes.has(node.parentId)) {
      nodes.get(node.parentId)!.children.push(node);
    }
  });

  const stripParent = (node: InternalCategory): NavCategory => ({
    id: node.id,
    title: node.title,
    handle: node.handle,
    children: node.children
      .sort(compareCategoryRank)
      .map(stripParent),
  });

  const roots = Array.from(nodes.values())
    .filter((node) => !node.parentId)
    .sort(compareCategoryRank);

  // Show all root categories in the primary nav (with or without subcategories).
  // Categories that do have children will render a dropdown; leaf categories link directly.
  const withChildren = roots
    .sort(compareCategoryRank)
    .map((node) => stripParent(node));

  const withoutChildren: NavCategory[] = [];

  return { withChildren, withoutChildren };
};

const isCategoryActive = (pathname: string | null, category: NavCategory): boolean => {
  if (!pathname || !category.handle) return false;
  const href = getCategoryHref(category.handle);
  return pathname === href || pathname.startsWith(`${href}/`) ||
    category.children.some(child => isCategoryActive(pathname, child));
};

function DepartmentList({ children, maxHeight, onWheel }: {
  children: React.ReactNode;
  maxHeight: number;
  onWheel: React.WheelEventHandler<HTMLDivElement>;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  const thumb = React.useRef<HTMLSpanElement>(null);
  const updateIndicator = React.useCallback(() => {
    const node = list.current;
    const indicator = thumb.current;
    if (!node || !indicator) return;
    const { clientHeight, scrollHeight, scrollTop } = node;
    // Overlay scrollbars disappear when idle. Keep the position visible in those browsers.
    const show = scrollHeight > clientHeight && node.offsetWidth === node.clientWidth;
    indicator.hidden = !show;
    if (!show) return;
    const height = Math.max(24, clientHeight * clientHeight / scrollHeight);
    indicator.style.height = `${height}px`;
    indicator.style.top = `${scrollTop / (scrollHeight - clientHeight) * (clientHeight - height)}px`;
  }, []);
  React.useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    updateIndicator();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(node);
    return () => observer.disconnect();
  }, [children, updateIndicator]);

  return (
    <div className={navStyles.departmentsColumn}>
      <div ref={list} className={`${navStyles.departmentsList} min-h-0 space-y-1 pr-2`}
        style={{ maxHeight }} onWheel={onWheel} onScroll={updateIndicator}>
        {children}
      </div>
      <span ref={thumb} className={navStyles.departmentThumb} aria-hidden="true" hidden />
    </div>
  );
}

const Header: React.FC = () => {
  const { count: cartCount, refresh: refreshCart } = useCartSummary();
  const cartQuery = useCart();
  const { customer, initializing } = useAuth();
  const [oweg10Visible, setOweg10Visible] = React.useState(false);
  const [cartPreviewOpen, setCartPreviewOpen] = React.useState(false);
  const [cartPreviewLoading, setCartPreviewLoading] = React.useState(false);
  const [cartPreviewItems, setCartPreviewItems] = React.useState<
    Array<{ id: string; title: string; qty: number; price: number; image?: string }>
  >([]);
  const [cartPreviewError, setCartPreviewError] = React.useState<string | null>(null);
  const cartPreviewTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cache for cart preview data
  const cartPreviewCache = React.useRef<{
    items: Array<{ id: string; title: string; qty: number; price: number; image?: string }>;
    timestamp: number;
    cartCount: number;
  } | null>(null);

  const CART_PREVIEW_CACHE_TTL = 30000; // 30 seconds
  const priceFormatter = React.useMemo(
    () =>
      new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 0,
      }),
    []
  );
  const [browseOpen, setBrowseOpen] = React.useState(false);
  const [expandedCol, setExpandedCol] = React.useState<string | null>(null);
  const [hasMounted, setHasMounted] = React.useState(false);
  const storeCategoriesQuery = useStoreCategories();
  const { navCategories, overflowCategories } = React.useMemo(() => {
    const raw = storeCategoriesQuery.data;
    if (!raw?.length) {
      return { navCategories: [] as NavCategory[], overflowCategories: [] as NavCategory[] };
    }
    const { withChildren, withoutChildren } = buildNavCategories(raw as MedusaCategory[]);
    return {
      navCategories: withChildren,
      overflowCategories: withoutChildren,
    };
  }, [storeCategoriesQuery.data]);
  const navCatsLoading =
    !hasMounted ||
    storeCategoriesQuery.isPending ||
    (storeCategoriesQuery.isFetching && !storeCategoriesQuery.data);
  const navCatsEmpty =
    hasMounted &&
    storeCategoriesQuery.isFetched &&
    !storeCategoriesQuery.isPending &&
    !navCatsLoading;
  const [isMobile, setIsMobile] = React.useState(false);
  const [viewportWidth, setViewportWidth] = React.useState(1280);
  const [desktopNavWidth, setDesktopNavWidth] = React.useState(0);
  const [showTopBarMobile, setShowTopBarMobile] = React.useState(true);
  const [mobileHomeHeaderHidden, setMobileHomeHeaderHidden] = React.useState(false);
  const [showDesktopCategories, setShowDesktopCategories] = React.useState(true);
  const lastMobileScrollYRef = React.useRef(0);
  const chromeIgnoreUntilRef = React.useRef(0);
  const expandedHeaderHeightRef = React.useRef(0);
  const chromeHiddenRef = React.useRef(false);

  const readMobileScrollY = React.useCallback(() => {
    if (typeof document === "undefined") return 0;
    const se = document.scrollingElement;
    return se?.scrollTop || window.pageYOffset || window.scrollY || 0;
  }, []);
  const { pincode: mobilePincode, place: mobilePlace, pickerOpen, openPicker, closePicker, choosePincode, fillPlace } = useDeliveryLocation();
  const [pinModalOpen, setPinModalOpen] = React.useState(false);
  const openDeliveryLocation = () => customer?.id ? openPicker() : setPinModalOpen(true);
  const [pinInput, setPinInput] = React.useState("");
  const [pinSaving, setPinSaving] = React.useState(false);
  const [pinError, setPinError] = React.useState<string | null>(null);
  const locationLabel = (hasMounted && (mobilePlace || mobilePincode)) || "Select location";

  // dropdown states for portal:
  const [activeCategoryId, setActiveCategoryId] = React.useState<string | null>(null);
  const [allOpen, setAllOpen] = React.useState(false);
  const [allPreviewId, setAllPreviewId] = React.useState<string | null>(null);
  const allPanelRef = React.useRef<HTMLDivElement | null>(null);

  const setScrollChromeVisible = React.useCallback((visible: boolean) => {
    setShowTopBarMobile(visible);
    setShowDesktopCategories(visible);
    chromeHiddenRef.current = !visible;
    if (!visible) {
      setActiveCategoryId(null);
      setAllOpen(false);
    }
    if (typeof document !== "undefined") {
      document.documentElement.dataset.owegScrollChrome = visible ? "show" : "hide";
    }
  }, []);

  const [selectedFilter, setSelectedFilter] = React.useState<
    | { type: "collection"; id?: string; handle?: string; title: string }
    | { type: "category"; id?: string; handle?: string; title: string }
    | { type: "all"; title: string }
    | null
  >({ type: "all", title: "All" });

  const [q, setQ] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<{ id: string; name: string; image?: string; handle?: string }[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = React.useState(false);
  const [suggestionsReady, setSuggestionsReady] = React.useState(false);
  const [suggestionsError, setSuggestionsError] = React.useState(false);
  const online = useOnlineStatus();
  const [showSuggest, setShowSuggest] = React.useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const mobileSearchExpanded = showTopBarMobile && !(pathname === "/" && mobileHomeHeaderHidden);
  const [isCategoryOverlayOpen, setIsCategoryOverlayOpen] = React.useState(false);
  const [isJoinOverlayOpen, setIsJoinOverlayOpen] = React.useState(false);
  const [isProfileOverlayOpen, setIsProfileOverlayOpen] = React.useState(false);

  // Check if overlays are open via body class
  React.useEffect(() => {
    const checkOverlays = () => {
      const body = document.body.classList;
      setIsCategoryOverlayOpen(body.contains('category-overlay-open'));
      setIsJoinOverlayOpen(body.contains('join-overlay-open'));
      setIsProfileOverlayOpen(body.contains('profile-overlay-open'));
    };
    checkOverlays();
    const observer = new MutationObserver(checkOverlays);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const isCategoryPage = pathname?.startsWith('/c/') || pathname === '/c' || isCategoryOverlayOpen;
  const isMobileSimplifiedHeader =
    isMobile &&
    (isCategoryOverlayOpen ||
      isJoinOverlayOpen ||
      isProfileOverlayOpen ||
      pathname?.startsWith('/wishlist') ||
      pathname === '/account' ||
      pathname === '/account/orders' ||
      pathname === '/checkout' ||
      pathname === '/login');
  const [, setMobileProfileOpen] = React.useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = React.useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = React.useState(false);
  const moreMenuRef = React.useRef<HTMLDivElement | null>(null);
  const desktopNavRef = React.useRef<HTMLDivElement | null>(null);
  const mountedRef = React.useRef(false);
  const allDesktopCategories = React.useMemo(() => [...navCategories, ...overflowCategories], [navCategories, overflowCategories]);
  const desktopMinColumnWidth = React.useMemo(() => (viewportWidth >= 1280 ? 180 : 170), [viewportWidth]);
  const desktopGridColumnGap = React.useMemo(() => 12, []);
  const desktopMaxColumnsFit = React.useMemo(() => {
    const available = Math.max(0, desktopNavWidth || viewportWidth);
    return Math.max(1, Math.floor((available + desktopGridColumnGap) / (desktopMinColumnWidth + desktopGridColumnGap)));
  }, [desktopNavWidth, viewportWidth, desktopMinColumnWidth, desktopGridColumnGap]);
  const desktopVisibleCapacity = React.useMemo(() => {
    const totalSlots = desktopMaxColumnsFit;
    return Math.max(0, totalSlots);
  }, [desktopMaxColumnsFit]);
  const desktopCategoryLimit = React.useMemo(() => {
    if (allDesktopCategories.length > desktopVisibleCapacity) {
      return Math.max(0, desktopVisibleCapacity - 1); // reserve one slot for All departments
    }
    return desktopVisibleCapacity;
  }, [allDesktopCategories.length, desktopVisibleCapacity]);
  const desktopVisibleCategories = React.useMemo(
    () => allDesktopCategories.slice(0, desktopCategoryLimit),
    [allDesktopCategories, desktopCategoryLimit]
  );
  const desktopMoreCategories = React.useMemo(
    () => allDesktopCategories.slice(desktopCategoryLimit),
    [allDesktopCategories, desktopCategoryLimit]
  );
  const desktopGridItems = React.useMemo(() => {
    const items: NavCategory[] = [...desktopVisibleCategories];
    if (desktopMoreCategories.length > 0) {
      items.unshift({ id: "__more__", title: "All Category", handle: "" } as NavCategory);
    }
    return items;
  }, [desktopVisibleCategories, desktopMoreCategories.length]);
  const desktopGridColumns = React.useMemo(
    () => Math.max(1, Math.min(desktopMaxColumnsFit, desktopGridItems.length)),
    [desktopGridItems.length, desktopMaxColumnsFit]
  );
  const mobileProfileRef = React.useRef<HTMLDivElement | null>(null);
  const profileMenuRef = React.useRef<HTMLDivElement | null>(null);
  const profileMenuTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const headerRootRef = React.useRef<HTMLElement | null>(null);

  const normalizeSuggestionText = React.useCallback((value?: string) => {
    const raw = (value || "").replace(/\s+/g, " ");
    let cleaned = "";
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      cleaned += code < 32 || code === 127 ? " " : raw[i];
    }
    return cleaned.replace(/\s+/g, " ").trim();
  }, []);

  const normalizeSuggestionImage = React.useCallback((value?: string) => {
    const v = (value || "").trim();
    if (!v || v === "null" || v === "undefined") return undefined;
    if (v.startsWith("//")) return `https:${v}`;
    if (v.startsWith("http://") || v.startsWith("https://") || v.startsWith("/")) return v;
    const s3Base = (process.env.NEXT_PUBLIC_S3_FILE_URL || "").replace(/\/$/, "");
    if (s3Base && !v.includes("://")) return `${s3Base}/${v.replace(/^\//, "")}`;
    return undefined;
  }, []);

  React.useEffect(() => {
    setHasMounted(true);
  }, []);

  React.useEffect(() => {
    if (!navCategories.length) return;
    prefetchMegaMenuBannersForCategories(navCategories, 1);
  }, [navCategories]);

  React.useEffect(() => {
    const headerEl = headerRootRef.current;
    if (!headerEl) return;

    const syncHeaderHeight = () => {
      // Force layout so safe-area / --oweg-sat padding is included before measure.
      void headerEl.offsetHeight;
      const rect = headerEl.getBoundingClientRect();
      // scrollHeight includes overflow:visible children (e.g. location row past
      // max-height on mobileSearchChrome) that still paint over the hero.
      const height = Math.ceil(Math.max(rect.height || 0, headerEl.scrollHeight || 0));
      if (!chromeHiddenRef.current && height > 0) {
        expandedHeaderHeightRef.current = height;
      }
      // Always match the visual header. Keeping the expanded height while chrome
      // is hidden left an empty gap where the category row used to be.
      const base = height > 0 ? height : expandedHeaderHeightRef.current;
      document.documentElement.style.setProperty("--app-header-height", `${base}px`);
    };

    syncHeaderHeight();
    window.addEventListener("resize", syncHeaderHeight);
    window.addEventListener("oweg:safe-area", syncHeaderHeight);
    window.visualViewport?.addEventListener("resize", syncHeaderHeight);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(syncHeaderHeight);
      observer.observe(headerEl);
    }

    // Native status-bar inset can arrive a tick after first paint.
    const retry = window.setTimeout(syncHeaderHeight, 120);
    const retry2 = window.setTimeout(syncHeaderHeight, 400);

    return () => {
      window.removeEventListener("resize", syncHeaderHeight);
      window.removeEventListener("oweg:safe-area", syncHeaderHeight);
      window.visualViewport?.removeEventListener("resize", syncHeaderHeight);
      window.clearTimeout(retry);
      window.clearTimeout(retry2);
      if (observer) observer.disconnect();
      document.documentElement.style.removeProperty("--app-header-height");
    };
  }, [isMobile, oweg10Visible, readMobileScrollY]);

  React.useEffect(() => {
    const navEl = desktopNavRef.current;
    if (!navEl) return;
    const syncNavWidth = () => {
      const width = navEl.getBoundingClientRect().width || 0;
      setDesktopNavWidth(width);
    };
    syncNavWidth();
    window.addEventListener("resize", syncNavWidth);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(syncNavWidth);
      observer.observe(navEl);
    }
    return () => {
      window.removeEventListener("resize", syncNavWidth);
      if (observer) observer.disconnect();
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    if (initializing) return;
    if (!customer) {
      setOweg10Visible(true);
      return;
    }

    const loadStatus = async () => {
      try {
        const res = await fetch("/api/store/oweg10/status", {
          cache: "no-store",
          credentials: "include",
        });
        const data = await res.json().catch(() => null);
        if (!cancelled) {
          setOweg10Visible(Boolean(data?.shouldShowBanner));
        }
      } catch {
        if (!cancelled) {
          setOweg10Visible(true);
        }
      }
    };

    void loadStatus();

    return () => {
      cancelled = true;
    };
  }, [customer, initializing]);

  // Check if cache is valid
  const isCartPreviewCacheValid = React.useCallback((): boolean => {
    if (!cartPreviewCache.current) return false;
    const now = Date.now();
    const age = now - cartPreviewCache.current.timestamp;
    const countMatches = cartPreviewCache.current.cartCount === cartCount;
    return age < CART_PREVIEW_CACHE_TTL && countMatches;
  }, [cartCount]);

  const previewItemsFromCart = React.useCallback((payload: unknown) => {
    const rawItems = extractCartItems(payload as Record<string, unknown> | undefined);
    return rawItems.map((item) => ({
      id: String(item.id || item.variant_id || item.product_id || Math.random()),
      title: String(item.title || (item.variant as { title?: string } | undefined)?.title || (item.product as { title?: string; name?: string } | undefined)?.title || (item.product as { name?: string } | undefined)?.name || "Product"),
      qty: Number(item.quantity) || 1,
      price:
        Number(item.total) ||
        Number(item.subtotal) ||
        Number(item.unit_price) * (Number(item.quantity) || 1) ||
        0,
      image:
        (typeof item.thumbnail === "string" && item.thumbnail) ||
        (item.variant as { thumbnail?: string } | undefined)?.thumbnail ||
        (item.product as { thumbnail?: string } | undefined)?.thumbnail ||
        (Array.isArray((item.product as { images?: { url?: string }[] } | undefined)?.images)
          ? (item.product as { images: { url?: string }[] }).images[0]?.url
          : undefined),
    }));
  }, []);

  const fetchCartPreview = React.useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && cartQuery.data) {
      const items = previewItemsFromCart(cartQuery.data);
      setCartPreviewItems(items);
      setCartPreviewError(null);
      setCartPreviewLoading(false);
      cartPreviewCache.current = { items, timestamp: Date.now(), cartCount };
      return;
    }
    // Check cache first if not forcing refresh
    if (!forceRefresh && isCartPreviewCacheValid() && cartPreviewCache.current) {
      setCartPreviewItems(cartPreviewCache.current.items);
      setCartPreviewError(null);
      setCartPreviewLoading(false);
      return;
    }

    try {
      setCartPreviewLoading(true);
      setCartPreviewError(null);

      // Get guest cart ID if available
      const guestCartId = typeof window !== "undefined" ? localStorage.getItem("guest_cart_id") : null;

      const res = await fetch("/api/medusa/cart", {
        cache: "no-store",
        credentials: "include",
        headers: {
          ...(guestCartId ? { "x-guest-cart-id": guestCartId } : {}),
        },
      });
      if (!res.ok) {
        setCartPreviewError("Unable to load cart");
        setCartPreviewItems([]);
        cartPreviewCache.current = null;
        return;
      }
      const data = await res.json();

      // Store guest cart ID if returned
      if (data.guestCartId && typeof window !== "undefined" && typeof data.guestCartId === "string") {
        localStorage.setItem("guest_cart_id", data.guestCartId);
      }

      type CartLine = {
        id?: string | number;
        title?: string;
        quantity?: number;
        total?: number;
        subtotal?: number;
        unit_price?: number;
        variant_id?: string | number;
        product_id?: string | number;
        thumbnail?: string;
        variant?: { title?: string; thumbnail?: string };
        product?: { title?: string; name?: string; thumbnail?: string; images?: { url?: string }[] };
      };
      type CartPayload = { items?: CartLine[]; line_items?: CartLine[] };
      const cart = (data?.cart as CartPayload) ?? (data as CartPayload);

      // Check both items and line_items
      const rawItems = cart?.items ?? cart?.line_items ?? [];

      // Debug logging
      if (cartCount > 0 && (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0)) {
        console.warn("Cart preview: Count is", cartCount, "but items array is empty or missing", {
          cart,
          data,
          rawItems,
        });
      }

      const items = Array.isArray(rawItems)
        ? rawItems.map((item) => ({
          id: String(item.id || item.variant_id || item.product_id || Math.random()),
          title: item.title || item.variant?.title || item.product?.title || item.product?.name || "Product",
          qty: Number(item.quantity) || 1,
          price:
            Number(item.total) ||
            Number(item.subtotal) ||
            Number(item.unit_price) * (Number(item.quantity) || 1) ||
            0,
          image:
            item.thumbnail ||
            item.variant?.thumbnail ||
            item.product?.thumbnail ||
            (Array.isArray(item.product?.images) ? item.product.images[0]?.url : undefined),
        }))
        : [];

      // Update cache
      cartPreviewCache.current = {
        items,
        timestamp: Date.now(),
        cartCount,
      };

      setCartPreviewItems(items);
    } catch (err) {
      console.warn("cart preview failed", err);
      setCartPreviewError("Unable to load cart");
      setCartPreviewItems([]);
      cartPreviewCache.current = null;
    } finally {
      setCartPreviewLoading(false);
    }
  }, [cartCount, cartQuery.data, isCartPreviewCacheValid, previewItemsFromCart]);

  const customerName = React.useMemo(() => {
    if (!customer) return "";
    const first = typeof customer.first_name === "string" ? customer.first_name.trim() : "";
    const last = typeof customer.last_name === "string" ? customer.last_name.trim() : "";
    const full = `${first} ${last}`.trim();
    if (full) return full;
    if (customer.email) {
      const [local] = customer.email.split("@");
      return local || customer.email;
    }
    return "Account";
  }, [customer]);
  // Keep SSR and first client paint identical — customer comes from client auth/storage.
  const deliverTitle =
    hasMounted && customer ? `Deliver to ${customerName}` : "Deliver to";

  // mapping from category id to trigger element
  const triggersRef = React.useRef<Record<string, HTMLElement | null>>({});
  const allTriggerRef = React.useRef<HTMLElement | null>(null);
  const cartTriggerRef = React.useRef<HTMLElement | null>(null);

  // timers to control delayed hide (prevents disappearing while moving mouse)
  const hideTimerRef = React.useRef<number | null>(null);
  /** True while user is interacting with mega-menu scrollbar/list (prevents hide+remount snap). */
  const megaMenuPointerActiveRef = React.useRef(false);
  const allHideTimerRef = React.useRef<number | null>(null);
  const categoryActivateTimerRef = React.useRef<number | null>(null);
  const activeCategoryIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    activeCategoryIdRef.current = activeCategoryId;
  }, [activeCategoryId]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Only open, anchored panels need to follow viewport or scroll changes.
  const [, forceRerender] = React.useState(0);
  const hasAnchoredPanel = Boolean(activeCategoryId || allOpen || cartPreviewOpen);
  React.useEffect(() => {
    if (!hasAnchoredPanel) return;
    let frame = 0;
    const reposition = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        forceRerender(value => value + 1);
      });
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, { capture: true, passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [hasAnchoredPanel]);

  // Cleanup menu timers on unmount
  React.useEffect(() => {
    return () => {
      if (profileMenuTimerRef.current) {
        clearTimeout(profileMenuTimerRef.current);
      }
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
      if (categoryActivateTimerRef.current) {
        window.clearTimeout(categoryActivateTimerRef.current);
      }
    };
  }, []);

  // Refresh cart when window gains focus (user returns to tab)
  React.useEffect(() => {
    const handleFocus = () => {
      void refreshCart();
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refreshCart]);

  // Invalidate cache when cart count changes
  React.useEffect(() => {
    if (cartPreviewCache.current && cartPreviewCache.current.cartCount !== cartCount) {
      cartPreviewCache.current = null;
      // If preview is open, refresh it
      if (cartPreviewOpen) {
        void fetchCartPreview(false);
      }
    }
  }, [cartCount, cartPreviewOpen, fetchCartPreview]);

  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => {
      setIsMobile(mq.matches);
      setViewportWidth(window.innerWidth || 1280);
    };
    update();
    mq.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      mq.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  React.useLayoutEffect(() => {
    const mobileHome = pathname === "/" ? window.matchMedia("(max-width: 767px)") : null;
    let homeScrollAnchor = readMobileScrollY();
    let homeHeaderHidden = false;
    let frame = 0;
    const handleBreakpoint = () => {
      homeScrollAnchor = lastMobileScrollYRef.current = readMobileScrollY();
      homeHeaderHidden = false;
      setMobileHomeHeaderHidden(false);
      setScrollChromeVisible(true);
    };
    mobileHome?.addEventListener("change", handleBreakpoint);
    let ticking = false;
    const handleScroll = (event?: Event) => {
      if (ticking) return;
      if (mobileHome?.matches && event && event.target !== document && event.target !== window) return;
      ticking = true;
      frame = window.requestAnimationFrame(() => {
        if (mobileHome?.matches) {
          const y = Math.max(0, readMobileScrollY());
          const focusedControl = headerRootRef.current?.querySelector("input:focus, :focus-visible");
          if (y < 24 || focusedControl || (homeHeaderHidden && homeScrollAnchor - y >= 16)) {
            homeScrollAnchor = y;
            if (homeHeaderHidden) {
              homeHeaderHidden = false;
              setMobileHomeHeaderHidden(false);
            }
          } else if (!homeHeaderHidden && y - homeScrollAnchor >= 32 && y >= (headerRootRef.current?.offsetHeight ?? 136)) {
            homeScrollAnchor = y;
            homeHeaderHidden = true;
            setMobileHomeHeaderHidden(true);
          } else {
            homeScrollAnchor = homeHeaderHidden ? Math.max(homeScrollAnchor, y) : Math.min(homeScrollAnchor, y);
          }
          ticking = false;
          return;
        }
        const now = Date.now();
        const yProbe = readMobileScrollY();
        const deltaProbe = yProbe - lastMobileScrollYRef.current;
        const ignoreActive = now < chromeIgnoreUntilRef.current;
        // Allow scroll-up to interrupt the post-hide ignore window so categories
        // can reappear on a sudden reverse scroll.
        const interruptHideWithUp =
          ignoreActive && chromeHiddenRef.current && deltaProbe < -8;
        if (ignoreActive && !interruptHideWithUp) {
          ticking = false;
          return;
        }
        const y = yProbe;
        const delta = deltaProbe;
        let nextVisible: boolean | null = null;
        if (y < 24) {
          nextVisible = true;
        } else if (delta > 8) {
          nextVisible = false;
        } else if (delta < -8) {
          nextVisible = true;
        } else {
          // Keep anchor so slow scrolls accumulate past the threshold.
          ticking = false;
          return;
        }

        const current =
          typeof document !== "undefined" && document.documentElement.dataset.owegScrollChrome === "hide"
            ? false
            : true;
        if (nextVisible !== current) {
          chromeIgnoreUntilRef.current = Date.now() + 420;
          setScrollChromeVisible(nextVisible);
          // Re-anchor after layout/transitions so induced scrollY does not bounce chrome.
          window.requestAnimationFrame(() => {
            lastMobileScrollYRef.current = readMobileScrollY();
            window.requestAnimationFrame(() => {
              lastMobileScrollYRef.current = readMobileScrollY();
            });
          });
          window.setTimeout(() => {
            lastMobileScrollYRef.current = readMobileScrollY();
          }, 350);
        }
        lastMobileScrollYRef.current = y;
        ticking = false;
      });
    };
    const syncFromCurrentPosition = () => {
      if (mobileHome?.matches) {
        window.cancelAnimationFrame(frame);
        ticking = false;
        homeScrollAnchor = homeHeaderHidden ? readMobileScrollY() : 0;
      }
      handleScroll();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") syncFromCurrentPosition();
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("pageshow", syncFromCurrentPosition);
    document.addEventListener("visibilitychange", onVisibilityChange);
    chromeIgnoreUntilRef.current = 0;
    handleBreakpoint();
    syncFromCurrentPosition();
    return () => {
      window.cancelAnimationFrame(frame);
      mobileHome?.removeEventListener("change", handleBreakpoint);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("pageshow", syncFromCurrentPosition);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset.owegScrollChrome;
      }
    };
  }, [pathname, readMobileScrollY, setScrollChromeVisible]);

  const fetchPlaceForPin = React.useCallback(async (pin: string) => {
    // Same-origin proxy — CSP connect-src blocks direct browser calls to api.postalpincode.in
    try {
      const res = await fetch(`/api/pincode/${encodeURIComponent(pin)}`);
      if (!res.ok) return null;
      const data = (await res.json()) as { place?: string | null };
      const place = typeof data?.place === "string" && data.place.trim() ? data.place.trim() : null;
      return place;
    } catch {
      return null;
    }
  }, []);

  React.useEffect(() => {
    if (!mobilePincode || mobilePlace) return;
    let cancelled = false;
    void fetchPlaceForPin(mobilePincode).then(place => {
      if (!cancelled && place) fillPlace(mobilePincode, place);
    });
    return () => { cancelled = true; };
  }, [fetchPlaceForPin, fillPlace, mobilePincode, mobilePlace]);

  React.useEffect(() => {
    if (pinModalOpen) {
      setPinInput(mobilePincode || "");
      setPinError(null);
    }
  }, [pinModalOpen, mobilePincode]);

  const handleSavePincode = React.useCallback(async () => {
    const pin = pinInput.trim();
    if (!/^[1-9]\d{5}$/.test(pin)) {
      setPinError("Please enter a valid pincode.");
      return;
    }

    setPinSaving(true);
    setPinError(null);
    try {
      const place = await fetchPlaceForPin(pin);
      if (!place) {
        setPinError("Could not find that pincode. Please try again.");
        return;
      }
      choosePincode(pin, place);
      toast.success(`Delivering to ${place}`);
      setPinModalOpen(false);
    } finally {
      setPinSaving(false);
    }
  }, [choosePincode, fetchPlaceForPin, pinInput]);

  const buildSearchParams = React.useCallback(
    (query: string, limit?: number) => {
      const params = new URLSearchParams({ q: query.trim() });
      if (typeof limit === "number") params.set("limit", String(limit));
      if (selectedFilter?.type === "category") {
        if (selectedFilter.id) params.append("categoryId", selectedFilter.id);
        else if (selectedFilter.handle) params.append("category", selectedFilter.handle);
      } else if (selectedFilter?.type === "collection") {
        if (selectedFilter.id) params.append("collectionId", selectedFilter.id);
        else if (selectedFilter.handle) params.append("collection", selectedFilter.handle);
      }
      return params;
    },
    [selectedFilter]
  );

  const navigateToSearch = React.useCallback(() => {
    const trimmed = q.trim();
    if (!trimmed) return;
    router.push(`/search?${buildSearchParams(trimmed).toString()}`);
    setShowSuggest(false);
  }, [q, router, buildSearchParams]);

  // Debounced Meilisearch suggestions (same engine as /search results)
  React.useEffect(() => {
    const trimmed = q.trim();
    setSuggestionsError(false);
    if (trimmed.length < 2 || !online) {
      setSuggestions([]);
      setSuggestionsLoading(false);
      setSuggestionsReady(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const id = setTimeout(() => {
      setSuggestionsLoading(true);
      setSuggestionsReady(false);
      const params = buildSearchParams(trimmed, 8);

      fetch(`/api/search?${params.toString()}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })
        .then((r) => {
          if (!r.ok) throw new Error("Search suggestions unavailable");
          return r.json();
        })
        .then((d) => {
          if (cancelled) return;
          type Row = {
            id?: string;
            title?: string;
            name?: string;
            thumbnail?: string;
            image?: string;
            handle?: string;
          };
          const rows: Row[] = Array.isArray(d)
            ? d
            : Array.isArray(d?.products)
              ? d.products
              : [];
          const list = rows
            .map((p) => ({
              id: String(p.id || "").trim(),
              name: normalizeSuggestionText(p.title || p.name || ""),
              image: normalizeSuggestionImage(p.thumbnail || p.image),
              handle: p.handle,
            }))
            .filter((p) => p.id && p.name);
          setSuggestions(list);
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setSuggestionsError(true);
        })
        .finally(() => {
          if (cancelled) return;
          setSuggestionsLoading(false);
          setSuggestionsReady(true);
        });
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(id);
      controller.abort();
    };
  }, [online, q, buildSearchParams, normalizeSuggestionImage, normalizeSuggestionText]);

  const showSuggestionsPanel =
    showSuggest && q.trim().length >= 2 && (!online || suggestionsLoading || suggestionsReady);

  const renderSuggestionsPanel = (mobile: boolean) => {
    if (!showSuggestionsPanel) return null;
    const panelClass = mobile
      ? `${navStyles.mobileSuggestions} bg-white rounded-xl shadow-xl ring-1 ring-black/5`
      : "absolute top-full left-0 mt-1 z-50 w-full bg-white rounded-md shadow-lg ring-1 ring-black/5 max-h-[60vh] overflow-auto";

    return (
      <div className={panelClass} role="listbox" aria-label="Search suggestions">
        {suggestionsLoading && (
          <div className="space-y-2 px-3 py-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-2 motion-safe:animate-pulse">
                <div className={`rounded bg-gray-200 ${mobile ? "h-10 w-10" : "h-9 w-9"}`} />
                <div className="h-3 flex-1 rounded bg-gray-200" />
              </div>
            ))}
          </div>
        )}
        {!online || (!suggestionsLoading && suggestions.length === 0) ? (
          <div role="status" className="px-4 py-3 text-sm text-gray-600">{!online ? "Reconnect to see suggestions." : suggestionsError ? "Suggestions unavailable. Press search to try again." : "No matching suggestions. Try another term."}</div>
        ) : null}
        {online && !suggestionsLoading &&
          suggestions.map((s) => {
            const slug = encodeURIComponent(String(s.handle || s.id));
            const href = `/productDetail/${slug}?id=${encodeURIComponent(String(s.id))}`;
            const thumbSize = mobile ? 40 : 36;
            return (
              <Link
                key={s.id}
                href={href}
                role="option"
                className={
                  mobile
                    ? "flex w-full items-center gap-3 px-4 py-2 hover:bg-gray-50"
                    : "flex w-full items-center gap-3 px-3 py-2 hover:bg-gray-50 cursor-pointer"
                }
                onClick={() => setShowSuggest(false)}
              >
                <span
                  className={`relative shrink-0 overflow-hidden bg-gray-100 ${
                    mobile ? "h-10 w-10 rounded-md" : "h-9 w-9 rounded"
                  }`}
                  aria-hidden
                >
                  {s.image ? (
                    // Native img avoids Next/Image alt-text spill when a remote thumb fails.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={s.image}
                      alt=""
                      width={thumbSize}
                      height={thumbSize}
                      className="h-full w-full object-cover"
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  ) : null}
                </span>
                <span
                  className={
                    mobile
                      ? "min-w-0 flex-1 truncate text-sm text-header-text"
                      : "min-w-0 flex-1 truncate text-sm text-gray-800"
                  }
                  title={s.name}
                >
                  {s.name}
                </span>
              </Link>
            );
          })}
      </div>
    );
  };

  // compute dropdown position & size (smaller than before)
  // use position: fixed so portal remains stable during page scroll
  const computeDropdownStyle = (
    triggerEl: HTMLElement | null,
    preferMaxWidth = 360,
    includeViewportMaxHeight = false
  ): React.CSSProperties => {
    if (!triggerEl) {
      return { left: 0, top: 0, visibility: "hidden" as const } as React.CSSProperties;
    }
    const rect = triggerEl.getBoundingClientRect();
    const gutter = 8;
    const preferredTop = rect.bottom + gutter;
    const edgePad = 16;
    const minLeft = 8;
    // Prefer full panel width; clamp only to the viewport — never by space-to-the-right of the trigger.
    const width = Math.min(preferMaxWidth, Math.max(220, window.innerWidth - edgePad * 2));
    let left = rect.left;
    if (left + width + edgePad > window.innerWidth) {
      // Right-align to the trigger when left-anchoring would overflow.
      left = rect.right - width;
    }
    left = Math.min(
      Math.max(minLeft, left),
      Math.max(minLeft, window.innerWidth - width - edgePad)
    );
    const style: React.CSSProperties = {
      position: "fixed" as const,
      left,
      top: preferredTop,
      width,
      zIndex: 9999,
      visibility: "visible" as const,
    };
    if (includeViewportMaxHeight) {
      style.maxHeight = Math.max(240, window.innerHeight - preferredTop - 16);
    }
    return style;
  };

  // helpers: start/clear hide timers for category dropdown
  const clearHideTimer = React.useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const clearCategoryActivateTimer = React.useCallback(() => {
    if (categoryActivateTimerRef.current) {
      window.clearTimeout(categoryActivateTimerRef.current);
      categoryActivateTimerRef.current = null;
    }
  }, []);

  const scheduleCategoryActivate = React.useCallback(
    (categoryId: string) => {
      clearCategoryActivateTimer();
      if (activeCategoryIdRef.current === categoryId) return;

      const category = allDesktopCategories.find((c) => c.id === categoryId);
      if (!category || category.children.length === 0) return;

      categoryActivateTimerRef.current = window.setTimeout(() => {
        setActiveCategoryId(categoryId);
        categoryActivateTimerRef.current = null;
      }, 120);
    },
    [allDesktopCategories, clearCategoryActivateTimer]
  );

  // increased default delay slightly so user moving mouse has buffer
  const startHideTimer = React.useCallback(
    (delay = 400) => {
      if (megaMenuPointerActiveRef.current) return;
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        if (megaMenuPointerActiveRef.current) return;
        setActiveCategoryId(null);
      }, delay);
    },
    [clearHideTimer]
  );

  // same for All dropdown (kept a longer delay for All)
  const clearAllHideTimer = React.useCallback(() => {
    if (allHideTimerRef.current) {
      window.clearTimeout(allHideTimerRef.current);
      allHideTimerRef.current = null;
    }
  }, []);
  const startAllHideTimer = React.useCallback(
    (delay = 600) => {
      clearAllHideTimer();
      allHideTimerRef.current = window.setTimeout(() => {
        if (allPanelRef.current?.contains(document.activeElement)) return;
        setAllOpen(false);
      }, delay);
    },
    [clearAllHideTimer]
  );

  const handleMenuWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const delta = event.deltaY;
    const atTop = scrollTop <= 0;
    const atBottom = scrollTop + clientHeight >= scrollHeight;
    const cannotScrollUp = delta < 0 && atTop;
    const cannotScrollDown = delta > 0 && atBottom;
    if (cannotScrollUp || cannotScrollDown) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  // Handle click outside to close dropdowns
  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const browseRoot = document.querySelector("[data-browse-root]");
      if (browseRoot && !browseRoot.contains(target)) {
        setBrowseOpen(false);
      }
      if (!target.closest("[data-search-root]")) {
        setShowSuggest(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setAllOpen(false);
      }
      if (mobileProfileRef.current && !mobileProfileRef.current.contains(target)) {
        setMobileProfileOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
      if (
        !target.closest("[data-nav-category]") &&
        !target.closest("[data-category-mega-menu]")
      ) {
        // start a short delay before closing active category to allow mouse to enter portal
        startHideTimer();
      }
    };
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [startHideTimer]);

  React.useEffect(() => {
    const endPointer = () => {
      if (!megaMenuPointerActiveRef.current) return;
      megaMenuPointerActiveRef.current = false;
    };
    document.addEventListener("pointerup", endPointer);
    document.addEventListener("pointercancel", endPointer);
    return () => {
      document.removeEventListener("pointerup", endPointer);
      document.removeEventListener("pointercancel", endPointer);
    };
  }, []);

  React.useEffect(() => {
    const shouldLock = pinModalOpen;
    if (!shouldLock) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [pinModalOpen]);

  // Dropdown portal for active category (inline element — NOT a nested component —
  // so Header re-renders do not remount the menu and reset scrollTop).
  const categoryMegaMenuPortal = (() => {
    if (!activeCategoryId) return null;
    const active = allDesktopCategories.find((c) => c.id === activeCategoryId);
    if (!active || !mountedRef.current) return null;
    const trigger = triggersRef.current[activeCategoryId] ?? null;
    const style = computeDropdownStyle(trigger, 680, true);
    const panelMax = typeof style.maxHeight === "number" ? style.maxHeight : 480;
    const listMaxHeightPx = Math.max(200, Math.min(360, panelMax - 176));

    return createPortal(
      <div
        // allow pointer to reach other nav items by disabling capture on wrapper
        style={{ position: "fixed", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none", zIndex: 1300 }}
        aria-hidden={!active}
      >
        <div
          data-category-mega-menu
          // actual visible panel handles hover/focus
          onMouseEnter={() => {
            clearCategoryActivateTimer();
            clearHideTimer();
          }}
          onMouseLeave={() => {
            startHideTimer();
          }}
          style={{
            ...style,
            pointerEvents: "auto",
            overflowY: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
          className={`${navStyles.categoryPanelEntrance} relative min-h-0 rounded-xl bg-white shadow-2xl ring-1 ring-black/5 p-3 border border-gray-100 before:content-[''] before:absolute before:-top-3.5 before:left-0 before:right-0 before:h-3.5`}
          role="menu"
        >
          <CategoryMegaMenu
            category={active}
            onClose={() => setActiveCategoryId(null)}
            listMaxHeightPx={listMaxHeightPx}
            onListPointerActiveChange={(activePtr) => {
              megaMenuPointerActiveRef.current = activePtr;
              if (activePtr) clearHideTimer();
            }}
          />
        </div>
      </div>,
      document.body
    );
  })();

  // Keep the portal mounted when captured scroll events reposition the header.
  const allDepartmentsPortal = (() => {
    if (!allOpen || isMobile || !mountedRef.current) return null;
    const trigger = allTriggerRef.current ?? null;
    const style = computeDropdownStyle(trigger, 740);
    const listHeight = Math.max(120, Math.min(340, window.innerHeight - Number(style.top || 0) - 104));
    const preview = allDesktopCategories.find((cat) => cat.id === allPreviewId) ?? allDesktopCategories[0];

    return createPortal(
      <div
        style={{ position: "fixed", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none", zIndex: 1250 }}
        aria-hidden={!allOpen}
      >
        <div
          ref={allPanelRef}
          onMouseEnter={() => clearAllHideTimer()}
          onMouseLeave={() => startAllHideTimer()}
          onFocusCapture={() => clearAllHideTimer()}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) startAllHideTimer();
          }}
          style={{
            ...style,
            maxHeight: `${Math.min(420, Math.max(180, window.innerHeight - Number(style.top || 0) - 16))}px`,
            pointerEvents: "auto",
          }}
          className={`${navStyles.departmentsPanel} ${navStyles.categoryPanelEntrance} rounded-xl bg-white p-3`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setAllOpen(false);
              allTriggerRef.current?.focus();
            }
          }}
          role="navigation"
          aria-label="All Category"
        >
          <div className={navStyles.panelHeading}>
            <span className={navStyles.panelHeadingIcon}><Menu className="h-4 w-4" /></span>
            <div>
              <p>Shop by category</p>
              <span>Find something for every day</span>
            </div>
          </div>
          <div className={navStyles.departmentsBody}>
          <DepartmentList maxHeight={listHeight} onWheel={handleMenuWheel}>
            {navCatsLoading && allDesktopCategories.length === 0 ? (
              <div className="px-3 py-2 text-sm text-gray-500">Loading categories…</div>
             ) : allDesktopCategories.length ? (
              allDesktopCategories.map((cat) => (
                <CategoryLink
                  key={cat.id}
                  href={getCategoryHref(cat.handle)}
                  className={`group flex items-center justify-between gap-2 px-2.5 py-2 transition ${navStyles.departmentLink}`}
                  data-preview-active={preview?.id === cat.id}
                  onMouseEnter={() => setAllPreviewId(cat.id)}
                  onFocus={() => setAllPreviewId(cat.id)}
                  onClick={() => setAllOpen(false)}
                >
                  <CategoryIconTile
                    handle={cat.handle}
                    title={cat.title}
                    size="sm"
                    orientation="horizontal"
                    labelWrap
                    className="min-w-0 flex-1"
                    labelClassName="text-[13px]"
                  />
                  <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
                </CategoryLink>
              ))
            ) : navCatsEmpty ? (
              <div className="px-3 py-2 text-sm text-gray-500">No additional categories</div>
            ) : null}
          </DepartmentList>
          {preview && (
            <div className={navStyles.departmentPreview}>
              <div className={navStyles.previewHeading}>
                <div><p>{preview.title}</p><span>Explore this department</span></div>
                <CategoryLink href={getCategoryHref(preview.handle)} onClick={() => setAllOpen(false)} className={navStyles.viewDepartment}>View all <ChevronRight size={14} aria-hidden="true" /></CategoryLink>
              </div>
              <div className={`${navStyles.subcategoryList} scrollbar-hide`} onWheel={handleMenuWheel}>
                {preview.children.length ? preview.children.map((subcategory) => (
                  <CategoryLink key={subcategory.id} href={getChildCategoryHref(preview.handle || preview.id, subcategory)} className={navStyles.subcategoryLink} onClick={() => setAllOpen(false)}>
                    <CategoryIconTile handle={subcategory.handle} title={subcategory.title} kind="subcategory" size="sm" orientation="horizontal" labelWrap className="w-full" labelClassName="text-xs" />
                  </CategoryLink>
                )) : <p className={navStyles.previewEmpty}>Browse all products in {preview.title}.</p>}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>,
      document.body
    );
  })();

  // Portal for Cart Preview
  const CartPreviewPortal: React.FC = () => {
    if (!cartPreviewOpen || !mountedRef.current) return null;
    const trigger = cartTriggerRef.current ?? null;
    if (!trigger) return null;

    const rect = trigger.getBoundingClientRect();
    const gutter = 8;
    const preferredTop = rect.bottom + gutter;
    const width = 320;
    const right = window.innerWidth - rect.right;

    // Create a bridge area to prevent gap between trigger and preview
    const bridgeWidth = Math.min(rect.width, 100);
    const bridgeStyle: React.CSSProperties = {
      position: "fixed",
      right: window.innerWidth - rect.right,
      top: rect.bottom,
      width: bridgeWidth,
      height: gutter + 4,
      pointerEvents: "auto",
      zIndex: 9998,
    };

    const style: React.CSSProperties = {
      position: "fixed",
      right: right,
      top: preferredTop,
      width,
      zIndex: 9999,
      visibility: "visible",
    };

    return createPortal(
      <>
        {/* Bridge area to prevent gap */}
        <div
          style={bridgeStyle}
          onMouseEnter={() => {
            if (cartPreviewTimer.current) clearTimeout(cartPreviewTimer.current);
          }}
        />
        <div
          style={{
            ...style,
            pointerEvents: "auto",
            backgroundColor: "#ffffff",
            opacity: 1,
            isolation: "isolate",
          }}
          className="bg-white rounded-2xl border border-gray-200 shadow-2xl ring-1 ring-black/5 p-3"
          onMouseEnter={() => {
            if (cartPreviewTimer.current) clearTimeout(cartPreviewTimer.current);
          }}
          onMouseLeave={() => {
            cartPreviewTimer.current = setTimeout(() => setCartPreviewOpen(false), 300);
          }}
        >
          <div className="flex items-center gap-2 mb-2 text-sm font-semibold text-header-text">
            <CartIcon className="w-4 h-4" count={cartCount} />
            <span>Cart preview</span>
          </div>
          {cartPreviewLoading ? (
            <p className="text-sm text-slate-500">Loading...</p>
          ) : cartPreviewError ? (
            <p className="text-sm text-rose-500">{cartPreviewError}</p>
          ) : cartPreviewItems.length === 0 ? (
            <p className="text-sm text-slate-600">Your cart is empty.</p>
          ) : (
            <div className="space-y-3">
              {cartPreviewItems.slice(0, 4).map((item) => (
                <div key={item.id} className="flex gap-3 items-center">
                  <div className="h-12 w-12 rounded-lg bg-gray-50 overflow-hidden flex-shrink-0">
                    {item.image ? (
                      <Image src={item.image} alt={item.title} width={48} height={48} className="h-full w-full object-contain" />
                    ) : (
                      <div className="h-full w-full bg-gray-100" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                    <p className="text-xs text-slate-500">Qty {item.qty}</p>
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{priceFormatter.format(item.price)}</div>
                </div>
              ))}
              {cartPreviewItems.length > 4 && (
                <p className="text-xs text-slate-500">+{cartPreviewItems.length - 4} more item(s)</p>
              )}
            </div>
          )}
          <div className="mt-3">
            <Link
              href="/cart"
              className="block text-center rounded-full bg-header-accent text-white text-sm font-semibold px-3 py-2 hover:bg-header-accent/90 transition"
              onClick={() => setCartPreviewOpen(false)}
            >
              View cart
            </Link>
          </div>
        </div>
      </>,
      document.body
    );
  };

  return (
    <header ref={headerRootRef} data-mobile-home={pathname === "/"} data-scroll-hidden={mobileHomeHeaderHidden} className={`fixed top-0 left-0 right-0 z-[120] w-full header-root bg-header-bg shadow-[0_2px_12px_rgba(0,0,0,0.06)] ${navStyles.mobileHomeHeader}`}>
      <div className="bg-header-bg">
        {/* Top Bar */}
        {!isMobile && (
          <div className={navStyles.topBar}>
            <div className={navStyles.topBarInner}>
              {oweg10Visible && <p className={navStyles.offer}><Tag size={15} aria-hidden /><span>Get 10% Extra off! - Use Code <strong>OWEG10</strong></span></p>}
              <nav className={navStyles.utilityLinks} aria-label="Shopping help">
                <Link href="/shipping-policy"><Truck size={16} aria-hidden /><span>Free shipping on orders ₹{FREE_SHIPPING_THRESHOLD_RUPEES}+</span></Link>
                <Link href="/account/orders"><PackageCheck size={16} aria-hidden /><span>Track Order</span></Link>
                <Link href="/contact"><CircleHelp size={16} aria-hidden /><span>Help &amp; Support</span></Link>
              </nav>
            </div>
          </div>
        )}

        {/* Main Header */}
        <div className="bg-header-bg">
          <div className={navStyles.mainContainer}>
            <div className={`${navStyles.desktopHeader} hidden md:flex`}>
              {/* Left Section: Logo + Location */}
              <div className={navStyles.brandLocation}>
                {/* Logo */}
                <Link href="/" className={`${navStyles.logo} logo-link`}>
                  <Image src="/oweg_logo.png" alt="OWEG" width={189} height={50} className="h-[36px] w-auto" />
                </Link>

                {/* Delivery Location - Hidden on category pages */}
                {!isCategoryPage && (
                  <button
                    type="button"
                    className={`${navStyles.location} hidden lg:flex location-block`}
                    onClick={openDeliveryLocation}
                  >
                    <LocationIcon className="w-5 h-5 text-header-text flex-shrink-0" />
                    <div className="text-left">
                      <p className="text-header-text text-xs leading-tight whitespace-nowrap">
                        {deliverTitle}
                      </p>
                      <p className="text-header-text font-medium text-xs leading-tight line-clamp-2">
                        {locationLabel}
                      </p>
                    </div>
                  </button>
                )}
              </div>

              {/* Search Bar - Center (flex: 1) */}
              <div className={navStyles.search}>
                <div className={`${navStyles.searchFrame} flex gap-0 relative items-stretch`}>
                  {/* Category Dropdown ("All") - Pixel Perfect */}
                  <div className="relative" data-browse-root>
                    <button
                      onClick={() => setBrowseOpen((v) => !v)}
                      className="h-10 px-4 bg-white border border-gray-300 border-r-0 rounded-l-md text-sm font-normal text-gray-700 flex items-center justify-between gap-2 hover:bg-gray-50 transition-colors focus:outline-none focus:ring-2 focus:ring-header-accent focus:ring-offset-0 focus:z-10"
                      type="button"
                      style={{
                        minWidth: '72px', maxWidth: '132px',
                      }}
                    >
                      <span className="truncate">{selectedFilter ? selectedFilter.title : "All"}</span>
                      <ChevronDown className={`w-4 h-4 text-gray-600 shrink-0 transition-transform duration-200 ${browseOpen ? "rotate-180" : ""}`} />
                    </button>
                    {browseOpen && (
                      <div className="absolute left-0 mt-1 z-[9999] bg-white rounded-md shadow-lg ring-1 ring-black/5 w-[320px] max-h-[70vh] overflow-auto p-1 scrollbar-hide">
                        <div className="mb-1 border-b border-gray-100 pb-1">
                          <button
                            onClick={() => {
                              setSelectedFilter({ type: "all", title: "All" });
                              setBrowseOpen(false);
                              setExpandedCol(null);
                            }}
                            className="w-full text-left px-2 py-2 text-sm hover:bg-gray-100 rounded"
                            type="button"
                          >
                            All
                          </button>
                        </div>
                        {navCatsLoading ? (
                          <div className="px-2 py-2 text-sm text-gray-500">Loading categories...</div>
                        ) : (
                          <>
                            {/* Show categories with children */}
                            {navCategories.map((cat) => (
                              <div key={cat.id} className="">
                                <button
                                  onClick={() => {
                                    const isOpen = expandedCol === cat.id;
                                    setExpandedCol(isOpen ? null : cat.id);
                                  }}
                                  className="w-full flex items-center justify-between px-2 py-2 text-sm hover:bg-gray-100 rounded"
                                  type="button"
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <CategoryIcon handle={cat.handle} title={cat.title} className="w-5 h-5" />
                                    <span className="truncate text-left">{cat.title}</span>
                                  </span>
                                  <ChevronRight className={`w-4 h-4 transition-transform ${expandedCol === cat.id ? "rotate-90" : ""}`} />
                                </button>
                                {expandedCol === cat.id && cat.children.length > 0 && (
                                  <div className="pl-3 pb-2">
                                    {cat.children.map((child) => (
                                      <button
                                        key={child.id}
                                        onClick={() => {
                                          setSelectedFilter({ type: "category", title: child.title, handle: child.handle });
                                          setBrowseOpen(false);
                                          setExpandedCol(null);
                                        }}
                                        className="w-full text-left block px-2 py-1.5 text-sm text-gray-800 hover:bg-gray-100 rounded"
                                        type="button"
                                      >
                                        {child.title}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                            {/* Show categories without children */}
                            {overflowCategories.map((cat) => (
                              <button
                                key={cat.id}
                                onClick={() => {
                                  setSelectedFilter({ type: "category", title: cat.title, handle: cat.handle });
                                  setBrowseOpen(false);
                                  setExpandedCol(null);
                                }}
                                className="w-full text-left px-2 py-2 text-sm hover:bg-gray-100 rounded flex items-center gap-2"
                                type="button"
                              >
                                <CategoryIcon handle={cat.handle} title={cat.title} className="w-5 h-5" />
                                <span>{cat.title}</span>
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Search Input - Pixel Perfect */}
                  <div className="flex-1 flex relative" data-search-root>
                    <Input
                      type="text"
                      placeholder={selectedFilter ? `Search in ${selectedFilter.title}...` : "Search for products, categories and more..."}
                      aria-label="Search products"
                      className={`${navStyles.searchInput} h-10 rounded-none border-y border-gray-300 border-x-0 px-4 text-sm`}
                      value={q}
                      onChange={(e) => {
                        setQ(e.target.value);
                        setShowSuggest(true);
                      }}
                      onFocus={() => setShowSuggest(true)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && q.trim()) {
                          navigateToSearch();
                        }
                      }}
                    />
                    {renderSuggestionsPanel(false)}
                  </div>

                  {/* Search Button - Square Green Button with Black Icon - Pixel Perfect */}
                  <Button
                    className="h-10 w-10 rounded-r-md bg-header-accent hover:bg-[#6bb832] active:bg-[#5aa028] text-black p-0 flex items-center justify-center transition-colors focus:outline-none focus:ring-2 focus:ring-header-accent focus:ring-offset-0 focus:z-10 border border-l-0 border-gray-300"
                    type="button"
                    onClick={() => {
                      navigateToSearch();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && q.trim()) {
                        navigateToSearch();
                      }
                    }}
                  >
                    <Search className="w-5 h-5 text-black" strokeWidth={2.5} />
                  </Button>
                </div>
              </div>

              {/* Right Section - Account, Orders, Cart */}
              <div className={navStyles.actions}>
                {/* Account Section - Always visible (like Amazon) */}
                <div
                  className="relative group"
                  ref={profileMenuRef}
                  onMouseEnter={() => {
                    clearTimeout(profileMenuTimerRef.current || undefined);
                    setProfileMenuOpen(true);
                  }}
                  onMouseLeave={() => {
                    profileMenuTimerRef.current = setTimeout(() => setProfileMenuOpen(false), 300) as ReturnType<typeof setTimeout>;
                  }}
                >
                  <button
                    type="button"
                    className={navStyles.accountButton}
                    onClick={() => setProfileMenuOpen(true)}
                    aria-label="Account menu"
                    aria-expanded={profileMenuOpen}
                    aria-haspopup="true"
                  >
                    <User size={21} aria-hidden />
                    <span className={navStyles.actionLabel}>Account <ChevronDown size={11} aria-hidden /></span>
                  </button>
                  {profileMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-2 z-[9999]"
                      style={{ backgroundColor: 'transparent' }}
                      onMouseEnter={() => {
                        clearTimeout(profileMenuTimerRef.current || undefined);
                        setProfileMenuOpen(true);
                      }}
                      onMouseLeave={() => {
                        profileMenuTimerRef.current = setTimeout(() => setProfileMenuOpen(false), 300) as ReturnType<typeof setTimeout>;
                      }}
                    >
                      {customer ? (
                        <AccountDropdown
                          customerName={customerName}
                          onSignOutClick={() => {
                            setProfileMenuOpen(false);
                            setLogoutModalOpen(true);
                          }}
                        />
                      ) : (
                        <GuestAccountDropdown />
                      )}
                    </div>
                  )}
                </div>

                {/* Wallet Balance */}
                {customer && (
                  <WalletBalance compact className="hidden lg:flex" />
                )}

                {/* Orders */}
                <Link href="/account/orders" className={`${navStyles.actionLink} hidden lg:flex`}>
                  <OrderIcon className="w-5 h-5 text-header-text shrink-0" />
                  <span className={navStyles.actionLabel}>Orders</span>
                </Link>

                {/* Cart */}
                <div
                  ref={(el) => { cartTriggerRef.current = el; }}
                  className="relative hover:opacity-80 transition-opacity"
                  onMouseEnter={() => {
                    if (cartPreviewTimer.current) {
                      clearTimeout(cartPreviewTimer.current);
                      cartPreviewTimer.current = null;
                    }
                    setCartPreviewOpen(true);
                    // Fetch will use cache if valid, or fetch fresh data
                    void fetchCartPreview(false);
                  }}
                  onMouseLeave={() => {
                    if (cartPreviewTimer.current) clearTimeout(cartPreviewTimer.current);
                    cartPreviewTimer.current = setTimeout(() => setCartPreviewOpen(false), 300);
                  }}
                >
                  <Link href="/cart" data-cart-target className={navStyles.actionLink}>
                    <div className="relative shrink-0">
                      <CartIcon className="w-6 h-6 text-header-text" count={cartCount} />
                    </div>
                    <span className={navStyles.actionLabel}>
                      Cart
                    </span>
                  </Link>
                </div>
              </div>
            </div>

            <div className={`flex flex-col gap-0 md:hidden bg-white ${navStyles.mobileHeaderSurface}`}>
              <div className={`bg-white/95 backdrop-blur border-b border-gray-100 ${navStyles.mobileHeaderSurface}`}>
                <div className={`grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 px-3 pb-2 ${navStyles.mobileBrandRow}`}>
                  <MobileShopMenu />
                  <div className="flex min-w-0 justify-center">
                    <Link href="/" className="flex items-center" aria-label="OWEG home">
                      <Image src="/oweg_logo.png" alt="OWEG" width={100} height={28} className="h-7 w-auto" priority />
                    </Link>
                  </div>
                  <div className="flex justify-end">
                    <NotificationBell className={`oweg-tap ${navStyles.mobileHeaderAction}`} />
                  </div>
                </div>

                {!isMobileSimplifiedHeader && (
                  <>
                    <div
                      data-search-expanded={mobileSearchExpanded}
                      className={`${navStyles.mobileSearchChrome} transition-[max-height,opacity,transform,margin] duration-300 ease-out ${
                        showTopBarMobile
                          ? // Must fit search + deliver-to row; max-h-40 was clipping
                            // location out of the header box while it still painted
                            // over the home hero ("THE HOME EDIT" cut off).
                            "max-h-[280px] opacity-100 translate-y-0 mt-1"
                          : "max-h-0 opacity-0 -translate-y-2 mt-0 pointer-events-none overflow-hidden"
                      }`}
                      aria-hidden={!mobileSearchExpanded}
                      inert={!mobileSearchExpanded}
                    >
                    <div className="relative mobile-search-bar px-3" data-search-root>
                      <Input
                        value={q}
                        onChange={(e) => {
                          setQ(e.target.value);
                          setShowSuggest(true);
                        }}
                        onFocus={() => setShowSuggest(true)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && q.trim()) {
                            navigateToSearch();
                          }
                        }}
                        placeholder="Search products, categories..."
                        aria-label="Search products"
                        className={`${navStyles.searchInput} ${navStyles.mobileSearchInput} h-12 rounded-full border-gray-200 bg-white shadow-sm pr-14`}
                      />
                      <div className="absolute inset-y-1 right-4 flex items-center">
                        <button
                          type="button"
                          aria-label="Search"
                          onClick={() => navigateToSearch()}
                          className={`${navStyles.searchSubmit} w-10 h-10 rounded-full bg-header-accent text-white flex items-center justify-center cursor-pointer`}
                        >
                          <Search className="w-5 h-5" />
                        </button>
                      </div>
                      {renderSuggestionsPanel(true)}
                    </div>

                    {/* Mobile Delivery Location / Category Label */}
                    {isCategoryPage ? (
                      <div className="px-4 py-3 border-b border-gray-200 bg-white">
                        <h2 className="text-lg font-semibold text-gray-900">Category</h2>
                      </div>
                    ) : (
                      <div className="px-3 py-1">
                        <div className="flex w-full items-center gap-2 text-sm">
                          <LocationIcon className="w-4 h-4 shrink-0 text-[#7AC943]" />
                          <span className="shrink-0 text-xs text-gray-600">Deliver to</span>
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900">
                            {locationLabel}
                          </span>
                          <button
                            type="button"
                            onClick={openDeliveryLocation}
                            className="oweg-tap -mr-2 flex shrink-0 items-center justify-center rounded-full text-gray-700"
                            aria-label="Change delivery location"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Navigation Bar — collapses on scroll down to free product space */}
          <nav
            className={`${navStyles.navigation} hidden md:block overflow-hidden transition-[max-height,opacity,transform] duration-300 ease-out ${
              showDesktopCategories
                ? "max-h-[220px] opacity-100 translate-y-0"
                : "max-h-0 opacity-0 -translate-y-2 pointer-events-none"
            }`}
            aria-hidden={!showDesktopCategories}
            inert={!showDesktopCategories}
            data-desktop-category-nav
          >
            <div ref={desktopNavRef} className={navStyles.navContainer}>
              <div className="py-1 relative" data-nav-scroll>
                {/* Compact department bar; the full catalog stays in All departments. */}
                {navCatsLoading ? (
                  <div className="py-3 text-sm text-gray-500">Loading categories...</div>
                ) : desktopGridItems.length > 0 ? (
                  <div className="w-full">
                    <div
                      className="grid w-full items-stretch gap-y-2"
                      style={{
                        gridTemplateRows: "minmax(0, 1fr)",
                        gridTemplateColumns: desktopGridColumns > 1
                          ? `144px repeat(${desktopGridColumns - 1}, minmax(0, 1fr))`
                          : "minmax(0, 144px)",
                        gridAutoFlow: "row",
                        columnGap: `${desktopGridColumnGap}px`,
                      }}
                    >
                      {desktopGridItems.map((cat) => {
                        if (cat.id === "__more__") {
                          return (
                            <div
                              key={cat.id}
                              ref={moreMenuRef}
                              className="relative min-w-0"
                              onMouseEnter={() => { clearAllHideTimer(); setAllOpen(true); }}
                              onMouseLeave={() => startAllHideTimer()}
                            >
                              <button
                                ref={(el) => {
                                  allTriggerRef.current = el;
                                }}
                                className={`${navStyles.categoryLink} ${navStyles.allDepartments}`}
                                onClick={() => { setAllOpen((v) => !v); }}
                                aria-haspopup="menu"
                                aria-expanded={allOpen}
                                data-open={allOpen}
                                type="button"
                              >
                                <span className={navStyles.categoryIcon}><Menu className="h-4 w-4" /></span>
                                <span className={navStyles.categoryText}>All Category</span>
                                <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${allOpen ? "rotate-180" : ""}`} />
                              </button>
                            </div>
                          );
                        }

                        const categoryHref = getCategoryHref(cat.handle);
                        const categoryActive = isCategoryActive(pathname, cat);
                        return (
                          <div
                            key={cat.id}
                            data-nav-category
                            className="relative group min-w-0"
                            onMouseEnter={() => {
                              clearHideTimer();
                              setAllOpen(false);
                              prefetchMegaMenuBanners(cat.handle);
                              scheduleCategoryActivate(cat.id);
                            }}
                            onMouseLeave={() => {
                              clearCategoryActivateTimer();
                              startHideTimer();
                            }}
                          >
                            <CategoryLink
                              href={categoryHref}
                              ref={(el: HTMLAnchorElement | null) => { triggersRef.current[cat.id] = el; }}
                              className={navStyles.categoryLink}
                              data-active={categoryActive || activeCategoryId === cat.id}
                              onClick={() => {
                                setSelectedFilter({ type: "category", title: cat.title, handle: cat.handle });
                              }}
                            >
                              <span className={navStyles.categoryIcon}><CategoryIcon
                                handle={cat.handle}
                                title={cat.title}
                                active={categoryActive || activeCategoryId === cat.id}
                                className="w-5 h-5"
                              /></span>
                              <span className={navStyles.categoryText}>{cat.title}</span>
                              <ChevronDown
                                className={`w-3 h-3 shrink-0 text-[#819077] transition-transform duration-200 ${
                                  activeCategoryId === cat.id ? "rotate-180" : ""
                                }`}
                              />
                            </CategoryLink>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : navCatsEmpty ? (
                  <div className="py-3 text-sm text-gray-500">No categories found.</div>
                ) : null}
              </div>
            </div>
          </nav>

        </div>
        {/* Close header wrappers */}
      </div>

      {/* Render dropdown portals (so they're never clipped by nav overflow) */}
      {categoryMegaMenuPortal}
      {allDepartmentsPortal}
      <CartPreviewPortal />

      {pickerOpen && !pinModalOpen && <SavedDeliveryAddresses onEnterPincode={() => {
        closePicker();
        setPinModalOpen(true);
      }} />}

      <PincodeModal
        open={pinModalOpen && mountedRef.current}
        onClose={() => {
          if (!pinSaving) setPinModalOpen(false);
        }}
        value={pinInput}
        onChange={setPinInput}
        onSave={() => {
          void handleSavePincode();
        }}
        saving={pinSaving}
        error={pinError}
        placeHint={mobilePlace}
      />

      <LogoutConfirmModal
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
      />
    </header>
  );
};

export default Header;

