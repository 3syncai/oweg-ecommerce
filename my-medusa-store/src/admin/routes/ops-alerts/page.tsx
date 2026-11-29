import { defineRouteConfig } from "@medusajs/admin-sdk"
import { BellAlert } from "@medusajs/icons"
import { Badge, Button, Container, Heading, Text } from "@medusajs/ui"
import { useCallback, useEffect, useState } from "react"

type Alert = {
  id: string
  event_type: string
  title: string
  body: string
  url: string | null
  read_at: string | null
  created_at: string
}
type Listing = { notifications: Alert[]; has_more: boolean; unread_count: number }

const PAGE = 25

async function call(body?: unknown, query = "") {
  const response = await fetch(`/admin/ops-alerts${query}`, {
    method: body ? "POST" : "GET",
    credentials: "include",
    cache: "no-store",
    headers: body ? { "content-type": "application/json" } : undefined,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(response.status === 401 || response.status === 403 ? "Only the superadmin can view operations alerts." : data.message || "Unable to load alerts.")
  }
  return data
}

const COLOR: Record<string, "red" | "orange" | "grey"> = {
  admin_payment_failure: "red",
  admin_refund_failed: "red",
  admin_payout_failed: "red",
  admin_delivery_failing: "orange",
}

export default function OpsAlerts() {
  const [list, setList] = useState<Alert[]>([])
  const [unread, setUnread] = useState(0)
  const [more, setMore] = useState(false)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const data: Listing = await call(undefined, `?limit=${PAGE}${unreadOnly ? "&unread=true" : ""}`)
      setList(data.notifications)
      setMore(data.has_more)
      setUnread(data.unread_count)
      setError("")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load alerts.")
    } finally {
      setLoading(false)
    }
  }, [unreadOnly])

  useEffect(() => {
    setLoading(true)
    void load()
    const interval = setInterval(() => { if (!document.hidden) void load() }, 30000)
    return () => clearInterval(interval)
  }, [load])

  const loadMore = async () => {
    try {
      const data: Listing = await call(undefined, `?limit=${PAGE}&offset=${list.length}${unreadOnly ? "&unread=true" : ""}`)
      setList((prev) => [...prev, ...data.notifications])
      setMore(data.has_more)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load more alerts.")
    }
  }

  const act = async (action: "read" | "archive", ids: string[] | "all") => {
    try {
      const result = await call({ action, ids })
      setUnread(result.unread_count)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.")
    }
  }

  const open = (alert: Alert) => {
    if (!alert.read_at) void act("read", [alert.id])
    if (alert.url) window.location.assign(`/app${alert.url}`)
  }

  return (
    <Container className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Heading>Operations Alerts{unread > 0 ? ` (${unread})` : ""}</Heading>
          <Text>Superadmin · Failed payments, refunds, payouts and notification delivery. Refreshes every 30 seconds.</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setUnreadOnly((value) => !value)}>{unreadOnly ? "Show all" : "Unread only"}</Button>
          {unread > 0 && <Button variant="secondary" onClick={() => void act("read", "all")}>Mark all read</Button>}
          <Button variant="secondary" onClick={() => void load()}>Refresh</Button>
        </div>
      </div>

      {error && <Text role="alert" className="text-ui-fg-error">{error}</Text>}
      {loading && !list.length && !error && <Text>Loading alerts…</Text>}
      {!loading && !error && !list.length && <Text className="py-6">{unreadOnly ? "No unread alerts." : "No alerts yet. Failures will appear here."}</Text>}

      <div className="divide-y divide-ui-border-base rounded-lg border border-ui-border-base">
        {list.map((alert) => (
          <div key={alert.id} className={`flex flex-wrap items-start justify-between gap-3 p-4 ${alert.read_at ? "" : "bg-ui-bg-highlight"}`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={COLOR[alert.event_type] ?? "grey"}>{alert.title}</Badge>
                {!alert.read_at && <Badge color="blue">New</Badge>}
                <Text size="small">{new Date(alert.created_at).toLocaleString()}</Text>
              </div>
              <Text className="mt-2 break-words">{alert.body}</Text>
            </div>
            <div className="flex gap-2">
              {alert.url && <Button size="small" variant="secondary" onClick={() => open(alert)}>Open</Button>}
              {!alert.read_at && <Button size="small" variant="transparent" onClick={() => void act("read", [alert.id])}>Mark read</Button>}
              <Button size="small" variant="transparent" onClick={() => void act("archive", [alert.id])}>Dismiss</Button>
            </div>
          </div>
        ))}
      </div>
      {more && <Button variant="secondary" onClick={() => void loadMore()}>Load more</Button>}
    </Container>
  )
}

export const config = defineRouteConfig({ label: "Ops Alerts", icon: BellAlert })
