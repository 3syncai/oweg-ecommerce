"use client";

import Script from "next/script";

const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();
const validMeasurementId = measurementId && /^G-[A-Z0-9]+$/.test(measurementId) ? measurementId : null;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function sendGa4Event(name: string, parameters: Record<string, unknown>) {
  if (!validMeasurementId || typeof window === "undefined") return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () {
    window.dataLayer?.push(arguments);
  };
  window.gtag("event", name, parameters);
}

export default function GoogleAnalytics() {
  if (!validMeasurementId) return null;

  const debugMode = process.env.NODE_ENV !== "production";
  const inlineSetup = `window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){window.dataLayer.push(arguments)};window.gtag('js',new Date());window.gtag('config','${validMeasurementId}',{debug_mode:${debugMode}});`;

  return (
    <>
      <Script id="oweg-google-analytics-setup" strategy="afterInteractive">
        {inlineSetup}
      </Script>
      <Script
        id="oweg-google-analytics-script"
        src={`https://www.googletagmanager.com/gtag/js?id=${validMeasurementId}`}
        strategy="afterInteractive"
      />
    </>
  );
}
