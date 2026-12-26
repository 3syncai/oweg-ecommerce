// app/layout.tsx
import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import localFont from "next/font/local";
import "./globals.css";
import ServiceWorkerRegister from "./sw-register";
import Footer from "./footer/Footer";
import Header from "./header/Header";
import MobileBottomNavShell from "@/components/mobile/MobileBottomNavShell";

import { Providers } from "./providers";
import CartSuccessMotion from "@/components/ui/CartSuccessMotion";
import CartProvider from "@/contexts/CartProvider";
import AuthProvider from "@/contexts/AuthProvider";
import DeliveryLocationProvider from "@/contexts/DeliveryLocationProvider";
import AppToaster from "@/components/ui/app-toaster";
import OfflineNotice from "@/components/ui/OfflineNotice";
import AffiliateRefCapture from "@/components/AffiliateRefCapture";
import SmoothScroll from "@/components/SmoothScroll";
import { DebugControllerProvider } from "@/components/debug-controller/DebugControllerProvider";
import SiteProtections from "@/components/debug-controller/SiteProtections";
import ConditionalWhatsAppWidget from "@/components/debug-controller/ConditionalWhatsAppWidget";
import ForceUpdateGate from "@/components/mobile/ForceUpdateGate";
import NativeBootSplash from "@/components/mobile/NativeBootSplash";
import NativePushPrompt from "@/components/mobile/NativePushPrompt";
import NativeStatusBar from "@/components/mobile/NativeStatusBar";
import { CategoryNavigationProvider } from "@/components/modules/CategoryNavigation";
import PWAInstallPrompt from "./components/PWAInstallPrompt";
import GoogleAnalytics from "@/components/analytics/GoogleAnalytics";

/** Self-hosted so CI/build does not depend on fonts.gstatic.com */
const manrope = localFont({
  src: [
    { path: "../fonts/manrope-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fonts/manrope-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../fonts/manrope-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../fonts/manrope-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-manrope",
  display: "swap",
});

const plusJakarta = localFont({
  src: [
    {
      path: "../fonts/plus-jakarta-sans-latin-600-normal.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "../fonts/plus-jakarta-sans-latin-700-normal.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  preload: false,
  variable: "--font-plus-jakarta",
  display: "swap",
});

const Header = dynamic(() => import("./header/Header"), {
  loading: () => <HeaderSkeleton />,
});

const siteMetadataBase = new URL(
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.oweg.in",
);

export const metadata: Metadata = {
  metadataBase: siteMetadataBase,
  title: {
    default: "OWEG - Home Appliances & Electronics",
    template: "%s | OWEG",
  },
  description:
    "Shop home appliances, kitchen utensils, and electronics at OWEG.",
  ...(process.env.SITE_NO_INDEX === "true"
    ? { robots: { index: false, follow: false } }
    : {}),
  applicationName: "OWEG",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
    shortcut: ["/favicon.ico"],
  },
  other: { display: "standalone" },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`scroll-smooth ${manrope.variable} ${plusJakarta.variable}`}
      suppressHydrationWarning
    >
      <body
        className={`${manrope.className} min-h-full antialiased scroll-smooth`}
        suppressHydrationWarning
      >
        <GoogleAnalytics />
        <Providers>
          <DebugControllerProvider>
            <AuthProvider>
              <DeliveryLocationProvider>
              <CartProvider>
                <CartSuccessMotion />
                <SmoothScroll />
                <ServiceWorkerRegister />
                <Suspense fallback={null}>
                  <AffiliateRefCapture />
                </Suspense>

                <CategoryNavigationProvider>
                <div className="min-h-screen flex flex-col">
                  <Header />

                  <main
                    data-storefront-content
                    className="min-h-svh flex-1 bg-[#fafbf7] md:min-h-0"
                    style={{
                      // Include safe-area in the fallback so Capacitor/iOS does not
                      // tuck the hero under the fixed header before JS measures it.
                      paddingTop:
                        "var(--app-header-height, calc(136px + max(env(safe-area-inset-top, 0px), var(--oweg-sat, 0px))))",
                    }}
                  >
                    {/* Kept inside the header offset so the announcement banner is
                        visible instead of sitting behind the fixed header. */}
                    <OfflineNotice />
                    <SiteProtections />
                    {children}
                  </main>

                  <Footer year={new Date().getUTCFullYear()} />
                  <MobileBottomNavShell />
                  <ConditionalWhatsAppWidget />
                  <PWAInstallPrompt />
                  <NativeStatusBar />
                  <NativeBootSplash />
                  <NativePushPrompt />
                  <ForceUpdateGate />
                </div>
                </CategoryNavigationProvider>

                <AppToaster />
              </CartProvider>
              </DeliveryLocationProvider>
            </AuthProvider>
          </DebugControllerProvider>
        </Providers>
      </body>
    </html>
  );
}
