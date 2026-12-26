import client from "prom-client"
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

/**
 * Prometheus metrics for the Medusa API process.
 *
 * - HTTP request count / latency / in-flight, labelled by method, route and
 *   status class (so response statuses are visible per endpoint).
 * - Outbound `fetch` calls (Razorpay, Shiprocket, ITL, Interakt, S3 presigns,
 *   push services, ...) labelled by host and status.
 * - Default Node.js runtime metrics (event loop lag, heap, GC, CPU, fds).
 *
 * Exposed at GET /metrics (src/api/metrics/route.ts) behind METRICS_TOKEN.
 * State lives on globalThis so a module that is bundled/loaded twice still
 * shares one registry (prom-client throws on duplicate registration).
 */

type Metrics = {
  register: client.Registry
  httpRequests: client.Counter<"method" | "route" | "status_class" | "status">
  httpDuration: client.Histogram<"method" | "route" | "status_class">
  httpInFlight: client.Gauge<string>
  outboundRequests: client.Counter<"host" | "status_class">
  outboundDuration: client.Histogram<"host">
}

const KEY = "__owegMetrics__"
const g = globalThis as unknown as Record<string, unknown>

function build(): Metrics {
  const register = new client.Registry()
  client.collectDefaultMetrics({ register })

  const httpRequests = new client.Counter({
    name: "oweg_http_requests_total",
    help: "HTTP requests handled by the Medusa API",
    labelNames: ["method", "route", "status_class", "status"] as const,
    registers: [register],
  })
  const httpDuration = new client.Histogram({
    name: "oweg_http_request_duration_seconds",
    help: "HTTP request duration in seconds",
    labelNames: ["method", "route", "status_class"] as const,
    buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [register],
  })
  const httpInFlight = new client.Gauge({
    name: "oweg_http_requests_in_flight",
    help: "HTTP requests currently being handled",
    registers: [register],
  })
  const outboundRequests = new client.Counter({
    name: "oweg_outbound_requests_total",
    help: "Outbound fetch() calls made by the API, by target host and status class",
    labelNames: ["host", "status_class"] as const,
    registers: [register],
  })
  const outboundDuration = new client.Histogram({
    name: "oweg_outbound_request_duration_seconds",
    help: "Outbound fetch() duration in seconds, by target host",
    labelNames: ["host"] as const,
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
    registers: [register],
  })

  return { register, httpRequests, httpDuration, httpInFlight, outboundRequests, outboundDuration }
}

export const metrics: Metrics = (g[KEY] as Metrics) || (g[KEY] = build()) as Metrics

const statusClass = (code: number) => `${Math.floor(code / 100)}xx`

/** Collapse a request into a low-cardinality route label. */
function routeLabel(req: MedusaRequest): string {
  const routePath = (req as unknown as { route?: { path?: string } }).route?.path
  const base = (req as unknown as { baseUrl?: string }).baseUrl || ""
  if (typeof routePath === "string" && routePath !== "/" && routePath !== "*") {
    return `${base}${routePath}`.replace(/\/+$/, "") || "/"
  }
  // No matched route (404, static, admin assets): keep only the first two
  // path segments so unknown URLs cannot blow up label cardinality.
  const path = String(req.originalUrl || req.url || "").split("?")[0]
  const seg = path.split("/").filter(Boolean).slice(0, 2)
  return seg.length ? `/${seg.join("/")}/*` : "/"
}

/** Express/Medusa middleware: records count, latency and status per route. */
export function httpMetricsMiddleware(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  if (String(req.url || "").startsWith("/metrics")) return next()

  const start = process.hrtime.bigint()
  metrics.httpInFlight.inc()
  let done = false

  const finish = () => {
    if (done) return
    done = true
    metrics.httpInFlight.dec()
    const seconds = Number(process.hrtime.bigint() - start) / 1e9
    const route = routeLabel(req)
    const status = res.statusCode || 0
    const cls = statusClass(status)
    const method = req.method || "UNKNOWN"
    metrics.httpRequests.inc({ method, route, status_class: cls, status: String(status) })
    metrics.httpDuration.observe({ method, route, status_class: cls }, seconds)
  }

  res.on("finish", finish)
  res.on("close", finish)
  next()
}

/**
 * Wrap global fetch once so every outbound call made through fetch() is
 * counted. Set METRICS_TRACK_FETCH=false to disable.
 */
const FETCH_KEY = "__owegFetchPatched__"
if (process.env.METRICS_TRACK_FETCH !== "false" && typeof globalThis.fetch === "function" && !g[FETCH_KEY]) {
  g[FETCH_KEY] = true
  const original = globalThis.fetch.bind(globalThis)

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let host = "unknown"
    try {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url
      host = new URL(raw).host || "unknown"
    } catch {
      /* relative or malformed URL: leave as "unknown" */
    }
    const start = process.hrtime.bigint()
    try {
      const response = await original(input, init)
      metrics.outboundRequests.inc({ host, status_class: statusClass(response.status) })
      metrics.outboundDuration.observe({ host }, Number(process.hrtime.bigint() - start) / 1e9)
      return response
    } catch (error) {
      metrics.outboundRequests.inc({ host, status_class: "error" })
      metrics.outboundDuration.observe({ host }, Number(process.hrtime.bigint() - start) / 1e9)
      throw error
    }
  }) as typeof fetch
}
