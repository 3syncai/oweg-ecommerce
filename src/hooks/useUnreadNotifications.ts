'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthProvider'

const EVENT = 'oweg:notifications-changed'

/** Tell every mounted bell/inbox to refetch (e.g. after marking items read). */
export function announceNotificationsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT))
}

/** Unread count for the signed-in customer. Refreshes on focus, on a slow interval and on demand. */
export function useUnreadNotifications(pollMs = 60_000) {
  const { customer, initializing } = useAuth()
  const customerId = customer?.id
  const [count, setCount] = useState(0)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!customerId) { setCount(0); return }
    try {
      const response = await fetch('/api/medusa/notifications/unread-count', { cache: 'no-store', signal })
      if (!response.ok) return
      const data = await response.json()
      if (typeof data.unread_count === 'number') setCount(data.unread_count)
    } catch { /* offline or aborted: keep the last known value */ }
  }, [customerId])

  useEffect(() => {
    if (initializing) return
    const controller = new AbortController()
    void refresh(controller.signal)
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh() }
    const timer = window.setInterval(onFocus, pollMs)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener(EVENT, onFocus)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
      window.removeEventListener(EVENT, onFocus)
    }
  }, [initializing, refresh, pollMs])

  return count
}
