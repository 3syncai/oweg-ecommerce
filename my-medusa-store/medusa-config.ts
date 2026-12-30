import { loadEnv, defineConfig } from "@medusajs/framework/utils"
import { resolveAdminBackendUrl } from "./src/lib/admin-backend-url"

loadEnv(process.env.NODE_ENV || "development", process.cwd())

const INSECURE_SECRETS = new Set([
  "",
  "supersecret",
  "changeme",
  "change-me",
  "dev-jwt-secret",
  "dev-cookie-secret",
  "secret",
  "password",
])

function resolveHttpSecret(
  envValue: string | undefined,
  name: "JWT_SECRET" | "COOKIE_SECRET",
  devFallback: string
): string {
  const isProduction = process.env.NODE_ENV === "production"
  const value = envValue?.trim()

  if (isProduction) {
    if (!value || INSECURE_SECRETS.has(value)) {
      throw new Error(
        `[medusa-config] ${name} must be set to a strong unique value in production.`
      )
    }
    return value
  }

  return value || devFallback
}

const jwtSecret = resolveHttpSecret(process.env.JWT_SECRET, "JWT_SECRET", "dev-jwt-secret")
const cookieSecret = resolveHttpSecret(process.env.COOKIE_SECRET, "COOKIE_SECRET", "dev-cookie-secret")

export default defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    http: {
      // CORS configuration — list every first-party origin that the browser
      // is allowed to hit /store, /admin, /auth from. Supports plain origins
      // OR regex literals wrapped in slashes (e.g. /^https:\/\/foo-.*$/).
      //
      // We include the production storefront, vendor portal, and their
      // Vercel preview deployments so PR previews work too. Any *_CORS env
      // var on the host *replaces* the matching default — when you set
      // STORE_CORS make sure it contains every URL listed below or things
      // will break in production.
      //
      //   Storefront:    https://oweg-ecommerce.vercel.app + previews
      //   Vendor portal: https://oweg-vendor-portal.vercel.app + previews
      //   Affiliate:     http://localhost:5000
      storeCors:
        process.env.STORE_CORS ||
        [
          "http://localhost:3000",
          "http://localhost:3001",
          process.env.VENDOR_CORS || "http://localhost:4000",
          "https://oweg-ecommerce.vercel.app",
          "https://oweg-vendor-portal.vercel.app",
          "/^https:\\/\\/oweg-ecommerce-[a-z0-9-]+\\.vercel\\.app$/",
          "/^https:\\/\\/oweg-vendor-portal-[a-z0-9-]+\\.vercel\\.app$/",
        ].join(","),
      adminCors: process.env.ADMIN_CORS || "http://localhost:7001",
      authCors:
        process.env.AUTH_CORS ||
        [
          "http://localhost:3000",
          "http://localhost:3001",
          process.env.VENDOR_CORS || "http://localhost:4000",
          "https://oweg-ecommerce.vercel.app",
          "https://oweg-vendor-portal.vercel.app",
          "/^https:\\/\\/oweg-ecommerce-[a-z0-9-]+\\.vercel\\.app$/",
          "/^https:\\/\\/oweg-vendor-portal-[a-z0-9-]+\\.vercel\\.app$/",
        ].join(","),
      jwtSecret,
      cookieSecret,
    },
    cookieOptions: {
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      secure: process.env.NODE_ENV === "production",
    },
  },
  admin: {
    // Call the Medusa API host directly in production. Routing admin auth
    // through Vercel rewrites (/api → Hostinger) causes intermittent ~30s
    // 502s (ROUTER_EXTERNAL_TARGET_CONNECTION_ERROR). Cross-origin cookies
    // work with cookieOptions sameSite=none + secure below; ADMIN_CORS /
    // AUTH_CORS must include the Vercel admin origin.
    //
    // Important: Vercel may set MEDUSA_ADMIN_BACKEND_URL to
    // https://ecomm-admin-ecru.vercel.app/api — treat that as a proxy URL and
    // replace it, otherwise login keeps 502'ing through the rewrite.
    backendUrl: resolveAdminBackendUrl(process.env.MEDUSA_ADMIN_BACKEND_URL),
    vite: () => ({
      // admin-bundler defines process.env as a plugin-only object. Give Vite
      // an explicit production constant so dependency development branches
      // and i18next debug logging are removed from deployed builds.
      define: {
        "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV === "production" ? "production" : "development"),
        "process.env.MEDUSA_ADMIN_BACKEND_URL": JSON.stringify(
          resolveAdminBackendUrl(process.env.MEDUSA_ADMIN_BACKEND_URL)
        ),
        "process.env.BACKEND_URL": JSON.stringify(
          resolveAdminBackendUrl(
            process.env.BACKEND_URL || process.env.MEDUSA_ADMIN_BACKEND_URL
          )
        ),
      },
      // After patch-package touches @medusajs/dashboard, stale Vite dep chunks
      // (chunk-XXXX.js 404) blank the whole admin. Force re-optimize on boot.
      optimizeDeps: {
        force: true,
        // Forced rebuilds can change chunk filenames without changing Vite's
        // browser hash. Give each dev boot its own cache key so open browsers
        // cannot reuse imports pointing at chunks from the previous boot.
        ...(process.env.NODE_ENV !== "production" ? {
          esbuildOptions: { define: { __OWEG_ADMIN_DEV_SESSION__: JSON.stringify(Date.now()) } },
        } : {}),
      },
      server: {
        allowedHosts: [
          "localhost",
          "127.0.0.1",
          ".trycloudflare.com",
          ...(process.env.DEV_TUNNEL_HOST
            ? [
                process.env.DEV_TUNNEL_HOST.replace(/^https?:\/\//, "").split("/")[0],
              ]
            : []),
        ],
      },
    }),
  },
  modules: [
    { resolve: "./src/modules/whatsapp-notification" },
    ...(process.env.REDIS_URL && (process.env.NODE_ENV === "production" || process.env.MEDUSA_DURABLE_REDIS === "true") ? [
      { resolve: "@medusajs/medusa/event-bus-redis", options: {
        redisUrl: process.env.REDIS_URL,
        // Medusa remembers completed subscribers; only failed handlers retry.
        ...(process.env.INTERAKT_ENABLED === "true" ? {
          jobOptions: { attempts: 5, backoff: { type: "exponential", delay: 5000 } },
        } : {}),
      } },
      { resolve: "@medusajs/medusa/workflow-engine-redis", options: { redis: { url: process.env.REDIS_URL } } },
      { resolve: "@medusajs/medusa/locking", options: { providers: [
        { resolve: "@medusajs/medusa/locking-redis", id: "redis", is_default: true, options: { redisUrl: process.env.REDIS_URL } },
      ] } },
    ] : []),
    // {
    //   resolve: "@medusajs/medusa/auth",
    //   dependencies: [Modules.CACHE, ContainerRegistrationKeys.LOGGER],
    //   options: {
    //     providers: [
    //       {
    //         resolve: "@medusajs/medusa/auth-emailpass",
    //         id: "emailpass",
    //         options: {
    //           // optional provider-specific options
    //         },
    //       },
    //     ],
    //   },
    // },
    {
      // Extends Medusa customer with customer_type / GST / referral_code columns
      // and OWEG customer-group assignment support.
      resolve: "./src/modules/customer",
    },
    {
      resolve: "@medusajs/file",
      options: {
        default: "s3",
        providers: [
          {
            resolve: "./src/modules/oweg-s3",
            id: "s3",
            options: {
              bucket: process.env.S3_BUCKET,
              region: process.env.S3_REGION,
              access_key_id: process.env.S3_ACCESS_KEY_ID,
              secret_access_key: process.env.S3_SECRET_ACCESS_KEY,
              file_url: (() => {
                const bucket = process.env.S3_BUCKET || ""
                const region = process.env.S3_REGION || "ap-south-1"
                const configured = (process.env.S3_FILE_URL || "").replace(/\/$/, "")
                if (configured && bucket && configured.includes(bucket)) return configured
                return bucket
                  ? `https://${bucket}.s3.${region}.amazonaws.com`
                  : configured
              })(),
            },
          },
        ],
      },
    },
    {
      resolve: "./src/modules/vendor",
    },
    {
      resolve: "./src/modules/vendor-brand-authorization",
    },
    {
      resolve: "./src/modules/flash-sale",
    },
    {
      resolve: "./src/modules/affiliate",
    },
    {
      resolve: "./src/modules/returns",
    },
    {
      resolve: "./src/modules/vendor-report",
    },
    {
      resolve: "./src/modules/blog",
    },
    // {
    //   resolve: "@medusajs/medusa/notification",
    //   options: {
    //     providers: [
    //       {
    //         resolve: "./src/modules/email-notifications",
    //         id: "resend-notification",
    //         options: {
    //           channels: ["email"],
    //           apiKey: process.env.RESEND_API_KEY,
    //           from: process.env.RESEND_FROM,
    //         },
    //       },
    //     ],
    //   },
    // },
  ],
})

