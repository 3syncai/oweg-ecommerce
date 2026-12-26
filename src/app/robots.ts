import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  // Set SITE_NO_INDEX=true for preview/staging deployments. This is separate
  // from NODE_ENV because Vercel preview builds also run in production mode.
  const noIndex = process.env.SITE_NO_INDEX === "true";

  return {
    rules: {
      userAgent: "*",
      // Keep staging crawlable so crawlers can read the noindex meta tag.
      allow: "/",
      disallow: [
        "/api/",
        "/account/",
        "/checkout",
        "/cart",
        "/login",
        "/signup",
        "/forgot",
        "/reset-password",
        "/orders",
        "/myaccount",
        "/debug-controller-4719",
        "/maintenance",
        "/offline",
        "/example",
      ],
    },
    ...(noIndex ? {} : { sitemap: absoluteUrl("/sitemap.xml") }),
  };
}
