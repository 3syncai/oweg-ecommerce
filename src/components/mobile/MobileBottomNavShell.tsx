"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { mobileDockActiveKey, mobileDockItems } from "./mobile-dock-items";
import styles from "./MobileBottomNav.module.css";

const tabletQuery = "(min-width: 768px)";

function subscribeViewport(update: () => void) {
  const media = window.matchMedia(tabletQuery);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}

function MobileDockFallback() {
  const active = mobileDockActiveKey(usePathname());
  return (
    <nav aria-label="Primary" className={styles.bottomNav}>
      <div className={styles.dock}>
        {mobileDockItems.map(({ key, label, href, icon: Icon }) => (
          <a key={key} href={href} className={styles.item} data-active={active === key}
            aria-current={active === key ? "page" : undefined} data-cart-target={key === "cart" ? "" : undefined}>
            <span className={styles.icon}><Icon size={22} aria-hidden="true" /></span>
            <span className={styles.label}>{label}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}

const MobileBottomNav = dynamic(() => import("./MobileBottomNav"), {
  ssr: false,
  loading: MobileDockFallback,
});

export default function MobileBottomNavShell() {
  const viewport = useSyncExternalStore(
    subscribeViewport,
    () => window.matchMedia(tabletQuery).matches ? "desktop" : "mobile",
    () => "initial",
  );

  if (viewport === "desktop") return null;
  return viewport === "initial" ? <MobileDockFallback /> : <MobileBottomNav />;
}
