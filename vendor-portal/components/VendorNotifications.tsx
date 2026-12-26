"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Text, clx } from "@medusajs/ui"
import { useRouter } from "next/navigation"
import { vendorNotificationsApi, type VendorInboxItem } from "@/lib/api/notifications"
import { useVendorLive } from "@/lib/useVendorLive"
import { VENDOR_NOTIFICATIONS_CHANGED, announceVendorNotificationsChanged } from "@/lib/vendor-notification-events"

const POLL_MS = 60_000
const PREVIEW = 8

function BellIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  )
}

export const timeAgo = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}

/** Server-backed vendor bell: unread state lives in the database, not in this browser. */
export default function VendorNotifications() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<VendorInboxItem[]>([])
  const [unread, setUnread] = useState(0)
  const [toast, setToast] = useState<VendorInboxItem | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const knownRef = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await vendorNotificationsApi.list({ limit: PREVIEW })
      setItems(data.notifications)
      setUnread(data.unread_count)
      const known = knownRef.current
      // Toast only for unread items that arrive while the portal is open, never on first load.
      if (known) {
        const fresh = data.notifications.find((item) => !item.read_at && !known.has(item.id))
        if (fresh) setToast(fresh)
      }
      knownRef.current = new Set(data.notifications.map((item) => item.id))
    } catch {
      // Keep the last known state when offline or signed out.
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load() }, POLL_MS)
    const onChanged = () => void load()
    window.addEventListener(VENDOR_NOTIFICATIONS_CHANGED, onChanged)
    return () => { window.clearInterval(timer); window.removeEventListener(VENDOR_NOTIFICATIONS_CHANGED, onChanged) }
  }, [load])

  // The pulse poller already detects vendor-side changes quickly; piggyback on it.
  useVendorLive({ onInvalidate: () => { void load() } })

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), 8000)
    return () => window.clearTimeout(id)
  }, [toast])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("click", onClick)
    return () => document.removeEventListener("click", onClick)
  }, [])

  const markRead = useCallback(async (ids: string[] | "all") => {
    setItems((prev) => prev.map((item) => (ids === "all" || ids.includes(item.id) ? { ...item, read_at: item.read_at ?? new Date().toISOString() } : item)))
    try {
      const result = await vendorNotificationsApi.markRead(ids)
      setUnread(result.unread_count)
      announceVendorNotificationsChanged()
    } catch {
      void load()
    }
  }, [load])

  const openItem = (item: VendorInboxItem) => {
    if (!item.read_at) void markRead([item.id])
    setOpen(false)
    setToast(null)
    if (item.url) router.push(item.url)
  }

  const badgeLabel = useMemo(() => (unread <= 0 ? null : unread > 9 ? "9+" : String(unread)), [unread])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={clx(
          "relative flex h-9 w-9 items-center justify-center rounded-lg border border-ui-border-base bg-ui-bg-base text-ui-fg-subtle transition-colors",
          "hover:bg-ui-bg-base-hover hover:text-ui-fg-base"
        )}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        title="Notifications"
      >
        <BellIcon />
        {badgeLabel ? (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
            {badgeLabel}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-[min(100vw-2rem,22rem)] overflow-hidden rounded-xl border border-ui-border-base bg-ui-bg-component shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-ui-border-base px-3 py-2.5">
            <Text weight="plus" size="small">Notifications</Text>
            <div className="flex items-center gap-3">
              {unread > 0 ? (
                <button type="button" className="text-xs text-ui-fg-muted hover:text-ui-fg-base" onClick={() => void markRead("all")}>
                  Mark all read
                </button>
              ) : null}
              <button type="button" className="text-xs text-ui-fg-muted hover:text-ui-fg-base"
                onClick={() => { setOpen(false); router.push("/notifications") }}>
                View all
              </button>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {items.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <Text size="small" className="text-ui-fg-subtle">No notifications yet</Text>
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={clx(
                    "flex w-full flex-col gap-0.5 border-b border-ui-border-base/70 px-3 py-3 text-left last:border-b-0 hover:bg-ui-bg-base-hover",
                    !item.read_at && "bg-ui-bg-highlight/40"
                  )}
                  onClick={() => openItem(item)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <Text size="small" weight="plus">{item.title}</Text>
                    <Text size="small" className="shrink-0 text-ui-fg-muted">{timeAgo(item.created_at)}</Text>
                  </div>
                  <Text size="small" className="text-ui-fg-subtle">{item.body}</Text>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] right-4 z-[60] w-[min(100vw-2rem,22rem)] rounded-xl border border-emerald-500/30 bg-ui-bg-component p-3 shadow-xl md:bottom-6 md:right-6" role="status">
          <div className="flex items-start justify-between gap-3">
            <button type="button" className="text-left" onClick={() => openItem(toast)}>
              <Text size="small" weight="plus">{toast.title}</Text>
              <Text size="small" className="mt-0.5 text-ui-fg-subtle">{toast.body}</Text>
            </button>
            <button type="button" className="text-xs text-ui-fg-muted hover:text-ui-fg-base" onClick={() => setToast(null)}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
