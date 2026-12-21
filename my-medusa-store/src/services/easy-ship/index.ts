import { DummyItlProvider } from "./dummy-itl"
import { ItlProvider } from "./itl"
import { ShiprocketEasyShipProvider } from "./shiprocket-adapter"
import { EkartProvider } from "./ekart"
import { EnviaProvider } from "./envia"
import { DtdcProvider } from "./dtdc"
import { ShadowfaxProvider } from "./shadowfax"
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
export { isEasyShipProviderName, parseEasyShipProviderName, EASY_SHIP_PROVIDER_NAMES } from "./provider-http"

let cached: { key: string; provider: EasyShipProvider } | null = null

function cacheKey(name: EasyShipProviderName, itlMode: string) {
  return `${name}:${itlMode}`
}

export function getEasyShipProvider(selected?: EasyShipProviderName | null): EasyShipProvider {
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
  } else if (name === "envia") {
    provider = new EnviaProvider()
  } else if (name === "dtdc") {
    provider = new DtdcProvider()
  } else if (name === "shadowfax") {
    provider = new ShadowfaxProvider()
  } else if (name === "velocity") {
    provider = new VelocityProvider()
  } else if (name === "xpressbees") {
    provider = new XpressbeesProvider()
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
