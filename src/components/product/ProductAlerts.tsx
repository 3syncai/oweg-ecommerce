'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Bell, BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthProvider'

type Kind = 'back_in_stock' | 'price_drop'

/** "Notify me" controls for the buy box: back-in-stock when sold out, price-drop when available. */
export default function ProductAlerts({ variantId, inStock }: { variantId?: string; inStock: boolean }) {
  const { customer, initializing } = useAuth()
  const customerId = customer?.id
  const kind: Kind = inStock ? 'price_drop' : 'back_in_stock'
  const [active, setActive] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const isActive = Boolean(variantId && active[`${variantId}:${kind}`])

  useEffect(() => {
    if (!variantId || !customerId) return
    const controller = new AbortController()
    fetch(`/api/medusa/product-alerts?variant_id=${encodeURIComponent(variantId)}`, { cache: 'no-store', signal: controller.signal })
      .then(response => (response.ok ? response.json() : { alerts: [] }))
      .then((data: { alerts?: { variant_id: string; kind: Kind }[] }) => {
        setActive(previous => {
          const next = { ...previous }
          for (const alert of data.alerts ?? []) next[`${alert.variant_id}:${alert.kind}`] = true
          return next
        })
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [variantId, customerId])

  if (!variantId || initializing) return null

  if (!customerId) {
    const redirect = typeof window === 'undefined' ? '/' : encodeURIComponent(window.location.pathname + window.location.search)
    return (
      <p className="my-2 text-sm text-slate-700">
        <Link href={`/login?redirect=${redirect}`} className="font-semibold text-[#155344] underline">Sign in</Link>{' '}
        to get {inStock ? 'price-drop' : 'back-in-stock'} alerts for this item.
      </p>
    )
  }

  const toggle = async () => {
    if (busy) return
    setBusy(true)
    const key = `${variantId}:${kind}`
    try {
      const response = await fetch('/api/medusa/product-alerts', {
        method: isActive ? 'DELETE' : 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ variant_id: variantId, kind }),
      })
      if (!response.ok) throw new Error()
      setActive(previous => ({ ...previous, [key]: !isActive }))
      toast.success(isActive ? 'Alert removed.' : inStock ? "We'll notify you if the price drops." : "We'll notify you when it's back in stock.")
    } catch {
      toast.error('Could not update the alert. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const Icon = isActive ? BellRing : Bell
  const label = inStock
    ? isActive ? 'Price-drop alert on' : 'Alert me if price drops'
    : isActive ? "We'll notify you when it's back" : 'Notify me when back in stock'
  return (
    <button type="button" onClick={toggle} disabled={busy} aria-pressed={isActive}
      className={`my-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 text-sm font-semibold transition ${isActive ? 'border-[#155344] bg-[#edf4e9] text-[#155344]' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'} disabled:opacity-60`}>
      <Icon size={18} aria-hidden="true" /> {label}
    </button>
  )
}
