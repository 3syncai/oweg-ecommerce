import { Button, Text } from "@medusajs/ui"
import { useEffect, useRef, useState } from "react"

export type ComparisonCourier = {
  courier_id: number
  courier_name: string
  rate: number | null
  freight_charge: number | null
  courier_service?: string | null
  courier_carrier?: string | null
  currency?: string | null
  rate_source?: string | null
  etd?: string | number | null
}

export type ComparisonQuote = {
  provider: string
  provider_label: string
  provider_test_mode?: boolean
  couriers: ComparisonCourier[]
  courier_error?: string | null
  package?: { weight: number; length: number; breadth: number; height: number }
}

type Entry = { name: string; data?: ComparisonQuote; error?: string }

const PROVIDERS: Array<{ id: string; label: string }> = [
  { id: "itl", label: "ITL" },
  { id: "shiprocket", label: "Shiprocket" },
  { id: "dtdc", label: "DTDC" },
  { id: "ekart", label: "Ekart" },
  { id: "envia", label: "Envia" },
  { id: "shadowfax", label: "Shadowfax" },
  { id: "velocity", label: "Velocity" },
  { id: "xpressbees", label: "Xpressbees" },
]

function priceOf(courier: ComparisonCourier) {
  const price = courier.rate ?? courier.freight_charge
  if (price == null || !Number.isFinite(Number(price)) || Number(price) < 0) return null
  if (courier.currency && courier.currency.toUpperCase() !== "INR") return null
  return Number(price)
}

/** Loads every provider's courier charges and books the clicked courier in one click. */
export function EasyShipComparison({
  endpoint,
  dimensions,
  booking,
  onBook,
}: {
  endpoint: string
  dimensions: { weight: string; length: string; breadth: string; height: string }
  booking?: boolean
  onBook: (quote: ComparisonQuote, courier: ComparisonCourier) => void | Promise<void>
}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [loading, setLoading] = useState(false)
  const [bookingKey, setBookingKey] = useState<string | null>(null)
  const requestId = useRef(0)
  const dimensionsKey = JSON.stringify(dimensions)
  const invalidDimensions = Object.values(dimensions).some(
    (value) => !Number.isFinite(Number(value)) || Number(value) <= 0
  )

  const compare = async () => {
    if (invalidDimensions) return
    const current = ++requestId.current
    setLoading(true)
    try {
      const results = await Promise.all(
        PROVIDERS.map(async (provider) => {
          try {
            const query = new URLSearchParams({ ...dimensions, provider: provider.id })
            const response = await fetch(`${endpoint}?${query}`, {
              credentials: "include",
              cache: "no-store",
            })
            const body = await response.json()
            if (!response.ok) throw new Error(body.message || "Could not load rates")
            return { name: provider.id, data: body as ComparisonQuote }
          } catch (error: any) {
            return { name: provider.id, error: error?.message || "Could not load rates" }
          }
        })
      )
      if (current === requestId.current) setEntries(results)
    } finally {
      if (current === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      void compare()
    }, 350)
    return () => {
      clearTimeout(timer)
      requestId.current++
    }
    // Reload when the package dimensions or booking target change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, dimensionsKey])

  const book = async (quote: ComparisonQuote, courier: ComparisonCourier) => {
    const key = `${quote.provider}:${courier.courier_id}`
    if (booking || bookingKey) return
    setBookingKey(key)
    try {
      await onBook(quote, courier)
    } finally {
      setBookingKey(null)
    }
  }

  return (
    <div className="rounded-xl border border-ui-border-base p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text weight="plus">Courier charges · ITL, Shiprocket, DTDC, Ekart, Envia, Shadowfax, Velocity, Xpressbees</Text>
        <Button
          size="small"
          variant="secondary"
          disabled={loading || invalidDimensions}
          onClick={() => void compare()}
        >
          {loading ? "Loading…" : "Refresh rates"}
        </Button>
      </div>
      <Text size="small" className="mt-2 text-ui-fg-muted">
        Click Book next to a courier to book it with that provider.
      </Text>
      {invalidDimensions ? (
        <Text size="small" className="mt-2 text-ui-fg-muted">
          Enter weight and dimensions to load courier charges.
        </Text>
      ) : null}
      {PROVIDERS.map((provider) => {
        const entry = entries.find((item) => item.name === provider.id)
        return (
          <div key={provider.id} className="mt-3 border-t border-ui-border-base pt-2">
            <Text weight="plus">
              {entry?.data?.provider_label || provider.label}
              {entry?.data?.provider_test_mode ? " (test rates)" : ""}
            </Text>
            {!entry && loading ? (
              <Text size="small" className="text-ui-fg-muted">
                Loading rates…
              </Text>
            ) : null}
            {(entry?.error || entry?.data?.courier_error) && (
              <Text size="small" className="text-red-600">
                {entry?.error || entry?.data?.courier_error}
              </Text>
            )}
            {entry?.data && !entry.data.courier_error && !entry.data.couriers?.length ? (
              <Text size="small">No couriers available.</Text>
            ) : null}
            {(entry?.data?.couriers || []).map((courier) => {
              const price = priceOf(courier)
              const quotedPackage = entry?.data?.package
              const staleQuote = Boolean(
                quotedPackage &&
                  (["weight", "length", "breadth", "height"] as const).some(
                    (field) => Number(quotedPackage[field]) !== Number(dimensions[field])
                  )
              )
              const key = `${provider.id}:${courier.courier_id}`
              return (
                <div
                  key={`${courier.courier_id}-${courier.courier_name}`}
                  className="mt-1 flex items-center justify-between gap-3 rounded border border-ui-border-base px-2 py-1.5 text-sm"
                >
                  <span className="min-w-0">
                    <span className="block">{courier.courier_name}</span>
                    {courier.etd ? (
                      <span className="block text-xs text-ui-fg-muted">ETD {courier.etd}</span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="tabular-nums font-medium">
                      {price == null ? "Rate unavailable" : `₹${price.toFixed(2)}`}
                      {price != null && courier.rate_source === "contract" ? " (contract estimate)" : ""}
                    </span>
                    <Button
                      size="small"
                      disabled={price == null || staleQuote || Boolean(booking) || Boolean(bookingKey) || loading}
                      isLoading={bookingKey === key}
                      onClick={() => void book(entry!.data!, courier)}
                    >
                      Book
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
