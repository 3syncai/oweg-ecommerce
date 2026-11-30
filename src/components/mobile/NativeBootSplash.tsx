"use client";

import { useEffect } from "react";
import { capacitorPlugin, isNativeApp } from "@/lib/native-app";

type SplashPlugin = {
  hide: (options?: { fadeOutDuration?: number }) => Promise<void>;
};

const NAVIGATION_WAIT_MS = 3000;

export default function NativeBootSplash() {
  useEffect(() => {
    if (!isNativeApp()) return;
    const splash = capacitorPlugin<SplashPlugin>("SplashScreen");
    if (!splash) return;

    const desktop = window.matchMedia("(min-width: 768px)");
    let finished = false;

    const hide = () => {
      if (finished) return;
      finished = true;
      observer.disconnect();
      desktop.removeEventListener("change", check);
      window.clearTimeout(timeout);
      void splash.hide({ fadeOutDuration: 200 }).catch(error => {
        console.warn("Unable to dismiss the native splash screen", error);
      });
    };

    const check = () => {
      const headerReady = Boolean(document.documentElement.dataset.owegScrollChrome);
      const dockReady = desktop.matches || Boolean(document.querySelector('[data-oweg-mobile-dock="interactive"]'));
      if (headerReady && dockReady) hide();
    };

    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-oweg-scroll-chrome"] });
    observer.observe(document.body, { childList: true, subtree: true });
    desktop.addEventListener("change", check);
    const timeout = window.setTimeout(hide, NAVIGATION_WAIT_MS);
    check();

    return () => {
      observer.disconnect();
      desktop.removeEventListener("change", check);
      window.clearTimeout(timeout);
    };
  }, []);

  return null;
}
