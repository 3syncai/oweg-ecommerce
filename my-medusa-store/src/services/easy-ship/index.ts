import { DummyItlProvider } from "./dummy-itl"
import { EkartProvider } from "./ekart"
import { ItlProvider } from "./itl"
import { ShadowfaxProvider } from "./shadowfax"
import { ShiprocketEasyShipProvider } from "./shiprocket-adapter"
import { VelocityProvider } from "./velocity"
import { XpressbeesProvider } from "./xpressbees"
import {
  getConfiguredEasyShipProviderName,
  getItlMode,
  type EasyShipProvider,
  type EasyShipProviderName,
} from "./types"

export type {
  EasyShipCourier,
  EasyShipCreateResult,
  EasyShipPickupAddress,
  EasyShipProvider,
  EasyShipProviderName,
  EasyShipServiceabilityInput,
} from "./types"

export {
  easyShipDisplayName,
  getConfiguredEasyShipProviderName,
  getItlMode,
} from "./types"

export { forceDummyItlStatus, getDummyShipmentByAwb } from "./dummy-itl"
export { parseEasyShipProviderName } from "./provider-http"

export function ekartCredentialsConfigured() {
  return Boolean(
    String(process.env.EKART_CLIENT_ID || "").trim() &&
      String(process.env.EKART_USERNAME || "").trim() &&
      String(process.env.EKART_PASSWORD || "").trim()
  )
}

export function xpressbeesCredentialsConfigured() {
  const token = String(process.env.XPRESSBEES_API_TOKEN || "").trim()
  const email = String(process.env.XPRESSBEES_EMAIL || "").trim()
  const password = String(process.env.XPRESSBEES_PASSWORD || "").trim()
  return Boolean(token || (email && password))
}

export function shadowfaxCredentialsConfigured() {
  return Boolean(
    String(process.env.SHADOWFAX_API_TOKEN || process.env.SHADOWFAX_TOKEN || process.env.SHADOWFAX_API_KEY || "").trim()
  )
}

export function velocityCredentialsConfigured() {
  return Boolean(
    String(process.env.VELOCITY_API_TOKEN || process.env.VELOCITY_TOKEN || process.env.VELOCITY_API_KEY || "").trim()
  )
}

export function configuredEasyShipProviders(): EasyShipProviderName[] {
  const configured: EasyShipProviderName[] = []
  if (
    (process.env.ITL_ACCESS_TOKEN && process.env.ITL_SECRET_KEY && getItlMode() === "live") ||
    (getItlMode() === "dummy" && getEasyShipProvider().name === "itl")
  ) {
    configured.push("itl")
  }
  if (process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD) configured.push("shiprocket")
  if (ekartCredentialsConfigured()) configured.push("ekart")
  if (xpressbeesCredentialsConfigured()) configured.push("xpressbees")
  if (shadowfaxCredentialsConfigured()) configured.push("shadowfax")
  if (velocityCredentialsConfigured()) configured.push("velocity")
  return configured
}

let cached: { key: string; provider: EasyShipProvider } | null = null

function cacheKey(name: EasyShipProviderName, itlMode: string) {
  return `${name}:${itlMode}`
}

export function getEasyShipProvider(selected?: EasyShipProviderName): EasyShipProvider {
  const name = selected || getConfiguredEasyShipProviderName()
  const itlMode = getItlMode()
  const key = cacheKey(name, itlMode)

  if (cached?.key === key) {
    return cached.provider
  }

  let provider: EasyShipProvider
  if (name === "shiprocket") {
    provider = new ShiprocketEasyShipProvider()
  } else if (name === "ekart") {
    provider = new EkartProvider()
  } else if (name === "xpressbees") {
    provider = new XpressbeesProvider()
  } else if (name === "shadowfax") {
    provider = new ShadowfaxProvider()
  } else if (name === "velocity") {
    provider = new VelocityProvider()
  } else if (itlMode === "live") {
    provider = new ItlProvider()
  } else {
    provider = new DummyItlProvider()
  }

  console.log(
    `[EasyShip] Using provider=${provider.name} display=${provider.displayName}` +
      (name === "itl" ? ` mode=${itlMode}` : "")
  )

  cached = { key, provider }
  return provider
}

/** Test helper — clear singleton between env changes. */
export function resetEasyShipProviderCache() {
  cached = null
}
