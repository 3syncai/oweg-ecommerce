import { authenticate, defineMiddlewares } from "@medusajs/framework/http"
import type {
  MedusaRequest,
  MedusaResponse,
  MedusaNextFunction,
} from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import cors from "cors"
import { isBlockedFromDraftConvert } from "../lib/vendor-order-visibility"
import { enforceAdminAccess, enforceAdminTokenRefresh } from "../lib/admin-access/middleware"
import { recordAdminActivity } from "../lib/admin-access/activity-middleware"
import { scopeAdminLogin } from "../lib/admin-access/admin-auth"
import { checkRateLimit, clientIpFromMedusaReq } from "../lib/simple-rate-limit"
import { requireVendorBearerMiddleware } from "./vendor/_lib/require-vendor-bearer"

/**
 * Cross-origin cookie middleware for Chrome/Safari.
 * Adds SameSite=None; Secure to Set-Cookie headers for cross-origin support.
 */
async function crossOriginCookieMiddleware(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  const originalSetHeader = res.setHeader.bind(res)

  res.setHeader = function (name: string, value: string | string[]): any {
    if (name.toLowerCase() === "set-cookie") {
      const modifyCookie = (cookie: string): string => {
        let modifiedCookie = cookie.replace(/;\s*SameSite=[^;]*/gi, "")
        if (!modifiedCookie.toLowerCase().includes("samesite")) {
          modifiedCookie += "; SameSite=None"
        }
        if (!modifiedCookie.toLowerCase().includes("secure")) {
          modifiedCookie += "; Secure"
        }
        return modifiedCookie
      }

      value = Array.isArray(value) ? value.map(modifyCookie) : modifyCookie(value)
    }
    return originalSetHeader(name, value)
  }

  next()
}

/**
 * Hard-coded allow-list of first-party frontend origins for /vendor/* routes.
 *
 * History note: this used to be built from env vars + defaults and piped
 * through `parseCorsOrigins(...)`. In production that produced 204 preflight
 * responses with NO `Access-Control-Allow-Origin` header for EVERY origin
 * (even localhost:3000), which blocked the browser. The most likely culprit
 * was that `parseCorsOrigins` was misinterpreting entries (a stray slash or
 * trailing comma converts an exact string into a regex, which then doesn't
 * match). Whatever the root cause, the safest and most debuggable fix is
 * to skip that helper entirely and use a small explicit allow-list +
 * a function-form origin matcher. If origin matching ever breaks again,
 * VENDOR_CORS_DEBUG=true makes it log every check.
 *
 * Production frontends:
 *   https://oweg-ecommerce.vercel.app          (storefront)
 *   https://oweg-vendor-portal.vercel.app      (vendor portal)
 * Plus every Vercel preview deployment for both projects.
 * Plus the usual localhost dev ports.
 *
 * Override / extend at runtime via:
 *   VENDOR_CORS, STORE_CORS, AUTH_CORS   (comma-separated exact origins)
 */
const VENDOR_ALLOWED_LITERAL_ORIGINS = new Set<string>([
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:4000",
  "http://localhost:9000",
  "https://oweg-ecommerce.vercel.app",
  "https://oweg-vendor-portal.vercel.app",
  "https://www.0weg.in",
  "https://0weg.in",
  "https://vendor.0weg.in",
  "https://oweg-ecommerce-o3lv.vercel.app"
])

// Anything matching these regexes is also allowed. Covers Vercel preview
// deployments which get a fresh subdomain on every push.
const VENDOR_ALLOWED_ORIGIN_PATTERNS: RegExp[] = [
  /^https:\/\/oweg-ecommerce-[a-z0-9-]+\.vercel\.app$/,
  /^https:\/\/oweg-vendor-portal-[a-z0-9-]+\.vercel\.app$/,
]

// Anyone can register `oweg-*-x.vercel.app` projects, so wildcard preview origins and
// localhost must not receive credentialed CORS in production (opt in explicitly if needed).
const IS_PRODUCTION = process.env.NODE_ENV === "production"
const ALLOW_PREVIEW_ORIGINS = !IS_PRODUCTION || process.env.ALLOW_PREVIEW_ORIGINS === "true"

function buildVendorAllowList(): { literal: Set<string>; patterns: RegExp[] } {
  const literal = new Set(
    [...VENDOR_ALLOWED_LITERAL_ORIGINS].filter(
      (o) => ALLOW_PREVIEW_ORIGINS || !/^http:\/\/localhost:/.test(o)
    )
  )
  const envSources = [
    process.env.VENDOR_CORS,
    process.env.AUTH_CORS,
    process.env.STORE_CORS,
  ]
  for (const src of envSources) {
    if (!src) continue
    for (const raw of src.split(",")) {
      const value = raw.trim()
      if (value) literal.add(value)
    }
  }
  return { literal, patterns: ALLOW_PREVIEW_ORIGINS ? VENDOR_ALLOWED_ORIGIN_PATTERNS : [] }
}

const VENDOR_CORS_DEBUG = process.env.VENDOR_CORS_DEBUG === "true"

function isOriginAllowedForVendor(origin: string): boolean {
  const { literal, patterns } = buildVendorAllowList()
  if (literal.has(origin)) return true
  for (const p of patterns) {
    if (p.test(origin)) return true
  }
  return false
}

/**
 * CORS middleware for /vendor/* routes.
 *
 * Medusa's built-in CORS only protects /store, /admin, /auth namespaces.
 * Custom /vendor routes need their own CORS handling, otherwise the browser
 * blocks all cross-origin requests with "No 'Access-Control-Allow-Origin'
 * header is present on the requested resource".
 */
function vendorCorsMiddleware(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  return cors({
    origin: (origin, callback) => {
      // Same-origin / curl / server-to-server requests have no Origin header.
      // Allow them — they aren't subject to browser CORS anyway.
      if (!origin) return callback(null, true)

      const ok = isOriginAllowedForVendor(origin)
      if (VENDOR_CORS_DEBUG) {
        console.log(
          `[vendorCors] origin=${origin} -> ${ok ? "ALLOW" : "DENY"}`
        )
      }
      // We pass `true` (not the origin string) so the `cors` package echoes
      // back the request's Origin exactly. Returning `false` here would
      // suppress the header and let the response fall through without
      // Access-Control-Allow-Origin — which is what was breaking production.
      callback(null, ok)
    },
    credentials: true,
    methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-publishable-api-key",
      "x-medusa-access-token",
    ],
  })(req as any, res as any, next as any)
}

/**
 * Prevent converting failed/incomplete Razorpay drafts to orders.
 * Convert is when Medusa reserves inventory — blocking here protects stock.
 */
async function blockFailedOnlineDraftConvert(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const path = (req.originalUrl || req.url || "").split("?")[0]
    const match = path.match(/\/admin\/draft-orders\/([^/]+)\/convert-to-order\/?$/)
    const orderId = match?.[1] || (req.params as { id?: string })?.id
    if (!orderId) return next()

    const orderModule = req.scope.resolve(Modules.ORDER) as {
      retrieveOrder: (
        id: string,
        config?: { select?: string[] }
      ) => Promise<{
        id: string
        status?: string
        is_draft_order?: boolean
        payment_status?: string
        metadata?: Record<string, unknown> | null
      }>
    }

    const order = await orderModule.retrieveOrder(orderId, {
      select: ["id", "status", "is_draft_order", "payment_status", "metadata"],
    })

    if (isBlockedFromDraftConvert(order)) {
      return res.status(409).json({
        type: "not_allowed",
        message:
          "Cannot convert this draft: online payment failed or was never completed. Converting would reserve inventory for a non-paid order.",
      })
    }
  } catch (err) {
    console.warn("[blockFailedOnlineDraftConvert] lookup failed; allowing convert path", err)
  }

  return next()
}

/** Log every admin draft hard-delete (stack + ids) so paid-orphan races are attributable. */
async function logDraftOrderHardDelete(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const orderId =
    typeof req.params?.id === "string"
      ? req.params.id
      : String(req.url || "").match(/draft-orders\/([^/?]+)/)?.[1] || "unknown"
  const stack = new Error("draft DELETE").stack || ""
  console.error("[DRAFT_HARD_DELETE]", {
    orderId,
    method: req.method,
    path: req.url,
    actor: (req as { auth_context?: { actor_id?: string } }).auth_context?.actor_id,
    stack: stack.split("\n").slice(0, 14).join("\n"),
    at: new Date().toISOString(),
  })
  return next()
}

/** Per-IP throttle for credential / OTP / signup endpoints that have no limiter of their own. */
function throttle(name: string, limit: number, windowMs = 60_000) {
  return (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (req.method !== "POST" && req.method !== "PUT") return next()
    const result = checkRateLimit({ key: `be-${name}:${clientIpFromMedusaReq(req as any)}`, limit, windowMs })
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSec))
      return res.status(429).json({ message: "Too many requests. Try again shortly." })
    }
    return next()
  }
}

export default defineMiddlewares({
  routes: [
    { matcher: "/auth/*", method: ["POST"], middlewares: [throttle("auth", 20)] },
    { matcher: "/store/customers/login-otp/*", method: ["POST"], middlewares: [throttle("customer-otp", 10)] },
    { matcher: "/store/customers/password-token", method: ["POST"], middlewares: [throttle("pwd-token", 5)] },
    { matcher: "/store/customers/reset-password", method: ["POST"], middlewares: [throttle("pwd-reset", 10)] },
    { matcher: "/store/customers/change-password", method: ["POST"], middlewares: [throttle("pwd-change", 10)] },
    {
      matcher: "/store/customers/delete-account",
      method: ["POST"],
      middlewares: [authenticate("customer", ["session", "bearer"]), throttle("account-delete", 5)],
    },
    { matcher: "/vendors/validate", method: ["POST"], middlewares: [throttle("vendor-validate", 15)] },
    { matcher: "/store/vendors/signup", method: ["POST"], middlewares: [throttle("vendor-signup", 5)] },
    { matcher: "/store/affiliate/register", method: ["POST"], middlewares: [throttle("affiliate-register", 5)] },
    { matcher: "/vendor/auth/change-password", method: ["POST"], middlewares: [throttle("vendor-pwd-change", 10)] },
    { matcher: "/admin/access/change-password", method: ["POST"], middlewares: [throttle("admin-pwd-change", 10)] },
    {
      matcher: "/store/push-inbox",
      method: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/notifications",
      method: ["GET", "POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/notifications/unread-count",
      method: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/product-alerts",
      method: ["GET", "POST", "DELETE"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/notification-preferences",
      method: ["GET", "PUT"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/admin/push-notifications",
      method: ["POST"],
      // Allow large selected audiences without increasing unrelated request limits.
      bodyParser: { sizeLimit: "5mb" },
      middlewares: [],
    },
    {
      matcher: "/store/push-subscriptions",
      method: ["GET", "POST", "DELETE"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/customer-wishlist",
      method: ["POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/return-requests/images",
      method: ["POST"],
      bodyParser: { sizeLimit: "5mb" },
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/orders/*/return-policy",
      method: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/orders/*/replacement-requests",
      method: ["GET", "POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/orders/*/invoice",
      method: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/orders/*/cancel",
      method: ["POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/return-requests",
      method: ["GET", "POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/products/:id/reviews",
      methods: ["POST"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/products/*/reviews/upload-media",
      method: ["POST"],
      bodyParser: false,
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/affiliate/upload-document",
      method: ["POST"],
      bodyParser: false,
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/auth",
      middlewares: [recordAdminActivity, crossOriginCookieMiddleware, scopeAdminLogin],
    },
    {
      matcher: "/auth/token/refresh",
      method: ["POST"],
      middlewares: [enforceAdminTokenRefresh],
    },
    {
      matcher: "/admin",
      middlewares: [recordAdminActivity, crossOriginCookieMiddleware, authenticate("user", ["session", "bearer", "api-key"]), enforceAdminAccess],
    },
    {
      method: ["POST"],
      matcher: "/admin/draft-orders/*/convert-to-order",
      middlewares: [blockFailedOnlineDraftConvert],
    },
    {
      method: ["DELETE"],
      matcher: "/admin/draft-orders/*",
      middlewares: [logDraftOrderHardDelete],
    },
    {
      matcher: "/vendor",
      middlewares: [
        vendorCorsMiddleware,
        crossOriginCookieMiddleware,
        requireVendorBearerMiddleware,
      ],
    },
  ],
})
