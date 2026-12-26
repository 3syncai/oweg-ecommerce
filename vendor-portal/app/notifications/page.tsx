"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Container, Heading, Text, clx } from "@medusajs/ui"
import VendorShell from "@/components/VendorShell"
import PageSkeleton from "@/components/PageSkeleton"
import { timeAgo } from "@/components/VendorNotifications"
import {
  vendorNotificationsApi, type VendorInboxItem, type VendorNotificationCategory,
} from "@/lib/api/notifications"
import { VENDOR_NOTIFICATIONS_CHANGED, announceVendorNotificationsChanged } from "@/lib/vendor-notification-events"

const PAGE = 20

export default function VendorNotificationsPage() {
  const router = useRouter()
  const [items, setItems] = useState<VendorInboxItem[]>([])
  const [more, setMore] = useState(false)
  const [unread, setUnread] = useState(0)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [categories, setCategories] = useState<VendorNotificationCategory[] | null>(null)
  const [prefError, setPrefError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await vendorNotificationsApi.list({ limit: PAGE, unread: unreadOnly })
      setItems(data.notifications); setMore(data.has_more); setUnread(data.unread_count); setError(null)
    } catch {
      setError("Unable to load notifications. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [unreadOnly])

  useEffect(() => { setLoading(true); void load() }, [load])
  useEffect(() => {
    const onChanged = () => void load()
    window.addEventListener(VENDOR_NOTIFICATIONS_CHANGED, onChanged)
    return () => window.removeEventListener(VENDOR_NOTIFICATIONS_CHANGED, onChanged)
  }, [load])
  useEffect(() => {
    vendorNotificationsApi.getPreferences().then((prefs) => setCategories(prefs.categories)).catch(() => setPrefError("Unable to load preferences."))
  }, [])

  const loadMore = async () => {
    setLoadingMore(true)
    try {
      const data = await vendorNotificationsApi.list({ limit: PAGE, offset: items.length, unread: unreadOnly })
      setItems((prev) => [...prev, ...data.notifications]); setMore(data.has_more)
    } catch {
      setError("Unable to load more notifications.")
    } finally {
      setLoadingMore(false)
    }
  }

  const apply = async (call: () => Promise<{ unread_count: number }>, optimistic: () => void) => {
    optimistic()
    try {
      const result = await call()
      setUnread(result.unread_count)
      announceVendorNotificationsChanged()
    } catch {
      void load()
    }
  }
  const markRead = (item: VendorInboxItem) => {
    if (item.read_at) return
    void apply(() => vendorNotificationsApi.markRead([item.id]),
      () => setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry))))
  }
  const markAll = () => void apply(() => vendorNotificationsApi.markRead("all"),
    () => setItems((prev) => prev.map((entry) => ({ ...entry, read_at: entry.read_at ?? new Date().toISOString() }))))
  const dismiss = (item: VendorInboxItem) => void apply(() => vendorNotificationsApi.archive([item.id]),
    () => setItems((prev) => prev.filter((entry) => entry.id !== item.id)))
  const open = (item: VendorInboxItem) => { markRead(item); if (item.url) router.push(item.url) }

  const togglePref = async (category: VendorNotificationCategory, channel: "email" | "in_app") => {
    const previous = categories
    setPrefError(null)
    setCategories((prev) => prev && prev.map((entry) => (entry.key === category.key ? { ...entry, [channel]: !entry[channel] } : entry)))
    try {
      const prefs = await vendorNotificationsApi.setPreference(category.key, { [channel]: !category[channel] })
      setCategories(prefs.categories)
    } catch {
      setCategories(previous); setPrefError("Could not save your change. Please try again.")
    }
  }

  if (loading && items.length === 0 && !error) {
    return <VendorShell><PageSkeleton label="Loading notifications…" stats={0} rows={4} cols={1} showAction /></VendorShell>
  }

  return (
    <VendorShell>
      <Container className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Heading level="h1" className="text-2xl md:text-3xl">Notifications{unread > 0 ? ` (${unread})` : ""}</Heading>
            <Text className="mt-1 text-ui-fg-subtle">Orders, returns, inventory, payouts and catalog updates for your store.</Text>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setUnreadOnly((value) => !value)}>{unreadOnly ? "Show all" : "Unread only"}</Button>
            {unread > 0 ? <Button variant="secondary" onClick={markAll}>Mark all read</Button> : null}
          </div>
        </div>

        {error ? (
          <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
            <Text className="text-ui-fg-error">{error}</Text>
            <Button className="mt-3" variant="secondary" onClick={() => { setLoading(true); void load() }}>Try again</Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-ui-border-base/70 bg-ui-bg-base">
            {items.length === 0 ? (
              <div className="px-4 py-16 text-center">
                <Text weight="plus">{unreadOnly ? "You're all caught up" : "No notifications yet"}</Text>
                <Text size="small" className="mt-2 text-ui-fg-subtle">New orders, return requests and stock alerts will appear here.</Text>
              </div>
            ) : (
              <ul className="divide-y divide-ui-border-base/70">
                {items.map((item) => (
                  <li key={item.id} className={clx("flex items-start gap-3 px-4 py-4", !item.read_at && "bg-ui-bg-highlight/40")}>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(item)}>
                      <div className="flex flex-wrap items-center gap-2">
                        {!item.read_at ? <span aria-label="Unread" className="h-2 w-2 rounded-full bg-red-500" /> : null}
                        <Text weight="plus">{item.title}</Text>
                        <Text size="small" className="text-ui-fg-muted">{timeAgo(item.created_at)}</Text>
                      </div>
                      <Text size="small" className="mt-1 text-ui-fg-subtle">{item.body}</Text>
                    </button>
                    <button type="button" className="shrink-0 text-xs text-ui-fg-muted hover:text-ui-fg-base" aria-label={`Dismiss ${item.title}`} onClick={() => dismiss(item)}>
                      Dismiss
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {more ? (
              <div className="border-t border-ui-border-base/70 p-3 text-center">
                <Button variant="secondary" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Load more"}</Button>
              </div>
            ) : null}
          </div>
        )}

        <section aria-labelledby="vendor-notification-prefs" className="rounded-xl border border-ui-border-base/70 bg-ui-bg-base p-4 md:p-6">
          <Heading level="h2" id="vendor-notification-prefs" className="text-lg">Notification preferences</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">Choose which updates also reach your email. Order, return, payout and catalog notices always appear in the portal.</Text>
          {prefError ? <Text role="alert" size="small" className="mt-3 text-ui-fg-error">{prefError}</Text> : null}
          {!categories ? (!prefError ? <Text size="small" className="mt-3 text-ui-fg-subtle">Loading…</Text> : null) : (
            <div className="mt-4 divide-y divide-ui-border-base/70">
              {categories.map((category) => (
                <div key={category.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <Text weight="plus">{category.label}</Text>
                    <Text size="small" className="text-ui-fg-subtle">{category.description}</Text>
                  </div>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={category.email} onChange={() => void togglePref(category, "email")} />
                      Email
                    </label>
                    {!category.transactional ? (
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={category.in_app} onChange={() => void togglePref(category, "in_app")} />
                        In portal
                      </label>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </Container>
    </VendorShell>
  )
}
