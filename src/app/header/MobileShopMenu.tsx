"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BadgePercent, ChevronRight, CircleHelp, Headphones, House, LayoutGrid, Menu, PackageCheck, Phone, ShieldCheck, ShoppingBag, Star, Tag, X } from "lucide-react";
import { CategoryLink } from "@/components/modules/CategoryNavigation";
import { requestMobileCategories } from "@/components/mobile/mobile-category-navigation";
import { COMPUTER_INPUT_GROUP_HANDLE, COOKWARE_GROUP_HANDLE } from "@/lib/home-subcategories";
import styles from "./HeaderNavigation.module.css";
import { defaultMobileMenu, parseMobileMenu } from "../../../my-medusa-store/src/shared/mobile-shop-menu";

const icons: Record<string, typeof Tag> = {
  "/brands": Tag, "/flash-sale": BadgePercent, "/specials": Star,
  "/account/orders": PackageCheck, "/account/help": CircleHelp,
  "/privacy-policy": ShieldCheck, "/contact": Phone,
};

const topCategories = [
  { title: "Coolers", artwork: "cooler", href: "/c/home-appliances/home-appliances-air-coolers" },
  { title: "Non-Stick Cookware", artwork: "cookware", href: `/c/${COOKWARE_GROUP_HANDLE}` },
  { title: "Irons", artwork: "iron", href: "/c/home-appliances/home-appliances-iron" },
  { title: "Pressure Cookers", artwork: "pressure-cooker", href: "/c/kitchen-appliances/kitchen-appliances-pressure-cookers" },
  { title: "Mixer Grinders & Juicers", artwork: "mixer", href: "/c/kitchen-appliances/kitchen-appliances-mixer-grinders-juicer" },
  { title: "Mouse & Keyboard", artwork: "keyboard-mouse", href: `/c/${COMPUTER_INPUT_GROUP_HANDLE}` },
];

const supportResources = [
  { label: "Privacy Policy", href: "/privacy-policy" },
  { label: "Contact Us", href: "/contact" },
];

type DrawerSwipe = { pointerId: number; x: number; y: number; dragging: boolean };

export default function MobileShopMenu() {
  const dialog = useRef<HTMLDialogElement>(null);
  const categories = useRef<HTMLElement>(null);
  const swipe = useRef<DrawerSwipe | null>(null);
  const swipeAnimation = useRef<Animation | null>(null);
  const suppressSwipeClick = useRef(false);
  const [items, setItems] = useState(defaultMobileMenu);
  const refreshing = useRef(false);
  const refreshAfter = useRef(0);

  const shop = items.filter(item => item.visible && item.section === "Shop");
  const support = [
    ...items.filter(item => item.visible && item.section === "Support"),
    ...supportResources.filter(resource => !items.some(item => item.href === resource.href)),
  ];

  function resetSwipe(drawer: HTMLDialogElement) {
    swipe.current = null;
    swipeAnimation.current?.cancel();
    swipeAnimation.current = null;
    drawer.style.removeProperty("translate");
  }

  function startSwipe(event: PointerEvent<HTMLDialogElement>) {
    if (event.pointerType !== "touch" || !event.isPrimary || swipeAnimation.current) return;
    if (event.target === event.currentTarget) return;
    swipe.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }

  function moveSwipe(event: PointerEvent<HTMLDialogElement>) {
    const gesture = swipe.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const left = gesture.x - event.clientX;
    const vertical = Math.abs(event.clientY - gesture.y);
    if (!gesture.dragging) {
      if (Math.max(Math.abs(left), vertical) < 12) return;
      if (left < vertical * 1.5 || left <= 0) {
        swipe.current = null;
        return;
      }
      gesture.dragging = true;
      suppressSwipeClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      event.currentTarget.style.translate = `${-Math.max(0, left - 12)}px`;
    }
  }

  function finishSwipe(event: PointerEvent<HTMLDialogElement>) {
    const gesture = swipe.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    swipe.current = null;
    if (!gesture.dragging) return;
    const drawer = event.currentTarget;
    const distance = gesture.x - event.clientX;
    const threshold = Math.max(64, drawer.offsetWidth * 0.22);
    const dismiss = event.type === "pointerup" && distance >= threshold;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (dismiss) drawer.close();
      return;
    }
    const animation = drawer.animate(
      [{ translate: drawer.style.translate || "0px" }, { translate: dismiss ? "-100%" : "0px" }],
      { duration: 160, easing: "ease-out", fill: "forwards" },
    );
    swipeAnimation.current = animation;
    animation.onfinish = () => {
      if (dismiss && drawer.open) drawer.close();
      resetSwipe(drawer);
    };
  }

  function openCategories() {
    dialog.current?.close();
    requestMobileCategories();
  }

  async function refreshMenu() {
    if (refreshing.current || Date.now() < refreshAfter.current) return;
    refreshing.current = true;
    refreshAfter.current = Date.now() + 5_000;
    try {
      const response = await fetch("/api/medusa/mobile-shop-menu", { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const menu = parseMobileMenu((await response.json()).items);
      if (menu) {
        setItems(menu);
        refreshAfter.current = Date.now() + 60_000;
      }
    } catch {
      // Keep the last loaded menu when the connection fails.
    } finally {
      refreshing.current = false;
    }
  }

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const syncViewport = () => {
      if (desktop.matches) dialog.current?.close();
    };
    syncViewport();
    desktop.addEventListener("change", syncViewport);
    return () => {
      desktop.removeEventListener("change", syncViewport);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        aria-label="Open shopping menu"
        aria-haspopup="dialog"
        className={styles.mobileHeaderAction}
        onClick={() => {
          if (!dialog.current?.open) dialog.current?.showModal();
          void refreshMenu();
        }}
      >
        <Menu size={22} aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-label="Shopping menu"
        className={styles.mobileShopDrawer}
        onPointerDownCapture={(event) => {
          if (event.isPrimary) suppressSwipeClick.current = false;
        }}
        onPointerDown={startSwipe}
        onPointerMove={moveSwipe}
        onPointerUp={finishSwipe}
        onPointerCancel={finishSwipe}
        onClose={(event) => resetSwipe(event.currentTarget)}
        onClickCapture={(event) => {
          // A completed drag can still synthesize a click on the dialog.
          if (!suppressSwipeClick.current || event.detail === 0) return;
          suppressSwipeClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className={styles.mobileShopPanel}>
          <div className={styles.mobileShopHeading}>
            <div>
              <Link href="/" prefetch={false} aria-label="OWEG home" onClick={() => dialog.current?.close()}>
                <Image src="/images/navigation/oweg-white.webp" alt="OWEG" width={204} height={51} unoptimized />
              </Link>
              <p className={styles.mobileShopBrandLine}>Home · Kitchen · Lifestyle</p>
              <div className={styles.mobileShopWelcome}>
                <p>Hello, Welcome to OWEG</p>
                <p>Shop smart for a better home</p>
              </div>
            </div>
            <button type="button" className={styles.mobileShopClose} aria-label="Close shopping menu"
              autoFocus onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <nav className={styles.mobileShopSections} aria-label="Shop and support">
            <div className={styles.mobileShopShortcuts} aria-label="Shop shortcuts">
              <button type="button" className={styles.mobileShopShortcut} data-featured="true" onClick={() => {
                categories.current?.focus({ preventScroll: true });
                categories.current?.scrollIntoView({ block: "start" });
              }}>
                <ShoppingBag size={22} aria-hidden="true" />
                <span>Shop</span>
              </button>
              {shop.map(({ label, href }) => {
                const Icon = icons[href] ?? Tag;
                return (
                  <Link key={href} href={href} prefetch={false} className={styles.mobileShopShortcut} onClick={() => dialog.current?.close()}>
                    <Icon size={22} aria-hidden="true" />
                    {href === "/flash-sale" && <i className={styles.mobileShopDealDot} aria-hidden="true" />}
                    <span>{href === "/flash-sale" && label === "Discounts" ? "Deals" : label}</span>
                  </Link>
                );
              })}
            </div>
            <section ref={categories} tabIndex={-1} className={styles.mobileShopCategories} aria-labelledby="mobile-shop-category-heading">
              <div className={styles.mobileShopCategoryHeading}>
                <h2 id="mobile-shop-category-heading">Shop by Category</h2>
                <button type="button" onClick={openCategories}>
                  View All <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
              <div className={styles.mobileShopCategoryGrid}>
                {topCategories.map(category => (
                  <CategoryLink key={category.href} href={category.href} prefetch={false}
                    className={styles.mobileShopCategoryTile} onClick={() => dialog.current?.close()}>
                    {/** Artwork is pre-sized WebP and the visible label names the link. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/images/navigation/categories/${category.artwork}.webp`}
                      width={76} height={50} alt="" loading="lazy" decoding="async" />
                    <span>{category.title}</span>
                  </CategoryLink>
                ))}
                <button type="button" className={styles.mobileShopCategoryTile} data-more="true" onClick={openCategories}>
                  <LayoutGrid size={25} aria-hidden="true" />
                  <span>More<br />Categories</span>
                </button>
              </div>
            </section>
            {support.length > 0 && (
              <section className={styles.mobileShopGroup} aria-label="Support">
                <h2><Headphones size={19} aria-hidden="true" /> Support</h2>
                <div className={styles.mobileShopLinks}>
                  {support.map(({ label, href }) => {
                    const Icon = icons[href] ?? CircleHelp;
                    return (
                      <Link key={href} href={href} prefetch={false} onClick={() => dialog.current?.close()}>
                        <span className={styles.mobileShopIcon}><Icon size={18} aria-hidden="true" /></span>
                        <span className={styles.mobileShopLabel}>{label}</span>
                        <ChevronRight className={styles.mobileShopArrow} size={16} aria-hidden="true" />
                      </Link>
                    );
                  })}
                </div>
              </section>
            )}
            <Link href="/c/kitchen-appliances" prefetch={false} className={styles.mobileShopPromotion} onClick={() => dialog.current?.close()}>
              <span className={styles.mobileShopPromotionIcon}><House size={34} aria-hidden="true" /></span>
              <span className={styles.mobileShopPromotionCopy}>
                <strong>The Home Edit</strong>
                <span>Big little home upgrades.</span>
                <span className={styles.mobileShopPromotionOffer}>Up to 80% OFF</span>
              </span>
              <ChevronRight className={styles.mobileShopPromotionArrow} size={24} aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </dialog>
    </>
  );
}
