"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { MouseEvent, ReactNode } from "react"
import { Button, Container, Heading, Text, clx } from "@medusajs/ui"
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Copy,
  Eye,
  FileText,
  Package,
  PackageCheck,
  Printer,
  RefreshCw,
  Search,
  Star,
  Truck,
  XCircle,
} from "lucide-react"
import VendorShell from "@/components/VendorShell"
import PageSkeleton from "@/components/PageSkeleton"
import PageHeader from "@/components/PageHeader"
import EmptyState from "@/components/EmptyState"
import StatusDot from "@/components/dashboard/StatusDot"
import { vendorOrdersApi } from "@/lib/api/client"
import { notifyVendorDataChanged, useVendorLive } from "@/lib/useVendorLive"
import { hasPageCache, pageCacheKey, peekPageCache, writePageCache } from "@/lib/page-cache"
import { useRouter, useSearchParams } from "next/navigation"

type VendorStage = "to_accept" | "to_pack" | "to_dispatch" | "in_transit" | "delivered" | "cancelled"
type StageFilter = "total" | VendorStage

type VendorWorkflow = {
  stage?: VendorStage
  accepted_at?: string
  shipping_method?: "easy" | "self"
  shipping_provider?: "itl" | "shiprocket" | string | null
  shiprocket_order_id?: string | number | null
  shiprocket_shipment_id?: string | number | null
  shiprocket_awb?: string | null
  shiprocket_status?: string | null
  cod_cash_collected_at?: string | null
  ndr_reason?: string | null
  ndr_at?: string | null
  rto_status?: string | null
  rto_at?: string | null
  easy_courier_id?: number | null
  easy_courier_partner?: string | null
  easy_courier_rate?: number | null
  easy_booking_status?: "intent" | "awaiting_admin" | "booked" | "cancelled" | null
  admin_booked_at?: string | null
  tracking_number?: string | null
  tracking_url?: string | null
  label_url?: string | null
  self_courier_partner?: string | null
  self_tracking_source?: "shiprocket" | "carrier_api" | "manual" | null
  self_awb?: string | null
  self_dispatch_rate?: number | null
  self_packing_info?: string | null
  self_delivery_confirmation?: string | null
  self_delivered_at?: string | null
  return_courier_rate?: number | null
  invoice_generated_at?: string
  rtd_at?: string
}

function isEasyShipBooked(workflow?: VendorWorkflow | null) {
  if (!workflow || workflow.shipping_method !== "easy") return false
  if (workflow.easy_booking_status === "cancelled") return false
  const awb = String(workflow.shiprocket_awb || workflow.tracking_number || "").trim()
  if (!awb) return false
  return workflow.easy_booking_status === "booked" || Boolean(workflow.admin_booked_at) || Boolean(workflow.shiprocket_awb)
}

function easyProviderLabel(workflow?: VendorWorkflow | null) {
  const provider = String(workflow?.shipping_provider || "").toLowerCase()
  if (provider === "itl") return "ITL"
  if (provider === "shiprocket") return "Shiprocket"
  const knownProviders: Record<string, string> = {
    ekart: "Ekart",
    envia: "Envia",
    dtdc: "DTDC",
    shadowfax: "Shadowfax",
    velocity: "Velocity",
    xpressbees: "Xpressbees",
  }
  if (knownProviders[provider]) return knownProviders[provider]
  if (provider) return provider.toUpperCase()
  const awb = String(workflow?.shiprocket_awb || workflow?.tracking_number || "")
  if (/^ITL-/i.test(awb)) return "ITL"
  if (awb) return "Shiprocket"
  return "ITL"
}

type VendorOrder = {
  id: string
  display_id?: string | number
  email?: string | null
  status?: string
  fulfillment_status?: string
  vendor_stage: VendorStage
  acceptance_deadline_at?: string | null
  acceptance_timed_out_at?: string | null
  order_update_notice?: { at?: string; previous_variant_title?: string | null; new_variant_title?: string | null;
    previous_unit_price?: number | null; unit_price?: number | null } | null
  vendor_status_label: string
  payment_type?: "Prepaid" | "PostPaid" | string
  total: number
  currency_code?: string
  created_at: string
  product_names?: string[]
  items?: Array<{ id: string; title: string; variant_title?: string; quantity: number; unit_price?: number }>
  shipping_address?: Record<string, any> | null
  billing_address?: Record<string, any> | null
  vendor_workflow?: VendorWorkflow
  taxable_amount?: number | null
  gst_amount?: number | null
  tcs_amount?: number | null
  tds_amount?: number | null
  commission_amount?: number | null
  settlement?: {
    taxable_amount: number
    gst_amount: number
    tcs_amount: number
    tds_amount: number
    commission_amount: number
    net_amount: number
    platform_fee?: number
    platform_gst?: number
    partner_commission?: number
    partner_gst?: number
    commission_gst?: number
    logistic_fee?: number
    logistic_gst?: number
    customer_shipping_fee?: number
    customer_shipping_gst?: number
    customer_shipping_total?: number
    return_fee?: number
    return_logistic_gst?: number
    listing_total?: number
    gst_rate?: number
    tcs_rate?: number
    tds_rate?: number
  } | null
  customer_details_hidden?: boolean
  cancelled?: boolean
  cancelled_by?: "admin" | "customer" | null
  cancellation_note?: string | null
  cancellation_at?: string | null
  cancellation_label?: string | null
  vendor_assignment_cancelled?: boolean
  assignment_cancellations?: Array<{ item_id: string; title: string; reason: string; at: string }>
  customer_reliability?: {
    rating: number | null
    label: string
    eligible_orders: number
    returns_count: number
    replacements_count: number
  }
}

const PAGE_SIZE = 10

const stageConfig: Array<{
  key: StageFilter
  label: string
  subtext: string
  icon: ReactNode
  tone: string
  iconTone: string
}> = [
  {
    key: "total",
    label: "Total orders",
    subtext: "All received",
    icon: <Clipboard size={18} />,
    tone: "border-ui-border-base/70",
    iconTone: "bg-ui-bg-subtle text-ui-fg-subtle",
  },
  {
    key: "to_accept",
    label: "To Accept",
    subtext: "Confirm first",
    icon: <CheckCircle2 size={18} />,
    tone: "border-amber-500/30",
    iconTone: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  {
    key: "to_pack",
    label: "To Pack",
    subtext: "Ship + invoice",
    icon: <Package size={18} />,
    tone: "border-sky-500/30",
    iconTone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  {
    key: "to_dispatch",
    label: "To Dispatch",
    subtext: "Ready to move",
    icon: <PackageCheck size={18} />,
    tone: "border-violet-500/30",
    iconTone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  {
    key: "in_transit",
    label: "In Transit",
    subtext: "On the way",
    icon: <Truck size={18} />,
    tone: "border-blue-500/30",
    iconTone: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  },
  {
    key: "delivered",
    label: "Delivered",
    subtext: "Completed",
    icon: <CheckCircle2 size={18} />,
    tone: "border-oweg-500/30",
    iconTone: "bg-oweg-500/10 text-oweg-700 dark:text-oweg-300",
  },
  {
    key: "cancelled",
    label: "Cancelled",
    subtext: "Terminated",
    icon: <XCircle size={18} />,
    tone: "border-rose-500/30",
    iconTone: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
]

const formatDate = (dateString: string) =>
  new Date(dateString).toLocaleDateString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  })

const formatCurrency = (amount: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount || 0)

const compactOrderId = (order: VendorOrder) => {
  if (order.display_id != null && String(order.display_id).trim() !== "") {
    return `#${order.display_id}`
  }
  const id = String(order.id || "")
  if (!id) return "N/A"
  if (id.length <= 18) return `#${id}`
  return `#${id.slice(0, 10)}...${id.slice(-5)}`
}

const addressLine = (address?: Record<string, any> | null) => {
  if (!address) return "N/A"
  return [
    `${address.first_name || ""} ${address.last_name || ""}`.trim(),
    address.address_1,
    address.address_2,
    address.city,
    address.province,
    address.postal_code,
    address.country_code,
  ]
    .filter(Boolean)
    .join(", ")
}

const customerName = (order: VendorOrder) => {
  if (order.vendor_stage === "delivered" || order.customer_details_hidden) {
    return "Hidden after delivery"
  }
  const address = order.shipping_address || order.billing_address
  return `${address?.first_name || ""} ${address?.last_name || ""}`.trim() || "N/A"
}

const customerPhone = (order: VendorOrder) => {
  if (order.vendor_stage === "delivered" || order.customer_details_hidden) {
    return "—"
  }
  return String(order.shipping_address?.phone || order.billing_address?.phone || "N/A")
}

const customerEmailDisplay = (order: VendorOrder) => {
  if (order.vendor_stage === "delivered" || order.customer_details_hidden) {
    return "Hidden after delivery"
  }
  return order.email || "N/A"
}

const customerRatingLabel = (order: VendorOrder) => {
  const reliability = order.customer_reliability
  if (!reliability || reliability.rating == null) return "New customer"
  return `${reliability.rating.toFixed(1)} / 5 · ${reliability.label}`
}

const addressLineSafe = (order: VendorOrder, address?: Record<string, any> | null) => {
  if (order.vendor_stage === "delivered" || order.customer_details_hidden) {
    return "Hidden after delivery"
  }
  return addressLine(address)
}

const isCancelledOrder = (order: {
  status?: string | null
  cancelled?: boolean
  vendor_stage?: string
}) =>
  order.cancelled === true ||
  String(order.vendor_stage || "").toLowerCase() === "cancelled" ||
  String(order.status || "").toLowerCase() === "canceled" ||
  String(order.status || "").toLowerCase() === "cancelled"

const stagePillClass = (stage: VendorStage, cancelled = false) => {
  if (cancelled || stage === "cancelled") {
    return "bg-rose-500/10 text-rose-800 ring-rose-500/20 dark:text-rose-300"
  }
  switch (stage) {
    case "delivered":
      return "bg-oweg-500/10 text-oweg-800 ring-oweg-500/20 dark:text-oweg-300"
    case "in_transit":
      return "bg-blue-500/10 text-blue-800 ring-blue-500/20 dark:text-blue-300"
    case "to_dispatch":
      return "bg-violet-500/10 text-violet-800 ring-violet-500/20 dark:text-violet-300"
    case "to_pack":
      return "bg-sky-500/10 text-sky-800 ring-sky-500/20 dark:text-sky-300"
    case "to_accept":
    default:
      return "bg-amber-500/10 text-amber-900 ring-amber-500/25 dark:text-amber-300"
  }
}

const VendorOrdersContent = () => {
  const router = useRouter()
  const searchParams = useSearchParams()
  const focusOrderId = searchParams.get("order")
  const stageFromUrl = searchParams.get("stage")
  const openedFocusOrderId = useRef<string | null>(null)
  const [selectedStage, setSelectedStage] = useState<StageFilter>(() => {
    const valid = stageConfig.some((item) => item.key === stageFromUrl)
    return valid ? (stageFromUrl as StageFilter) : "total"
  })
  const [search, setSearch] = useState("")
  const [searchDebounced, setSearchDebounced] = useState("")
  const [page, setPage] = useState(1)

  type OrdersCachePayload = {
    orders: VendorOrder[]
    stageCounts: Record<StageFilter, number>
    totalFiltered: number
  }

  const ordersCacheKey = pageCacheKey("orders", {
    stage: selectedStage,
    page,
    q: searchDebounced || undefined,
  })
  const cachedOrders = peekPageCache<OrdersCachePayload>(ordersCacheKey)

  const [orders, setOrders] = useState<VendorOrder[]>(() => cachedOrders?.orders ?? [])
  const [stageCounts, setStageCounts] = useState<Record<StageFilter, number>>(
    () =>
      cachedOrders?.stageCounts ?? {
        total: 0,
        to_accept: 0,
        to_pack: 0,
        to_dispatch: 0,
        in_transit: 0,
        delivered: 0,
        cancelled: 0,
      }
  )
  const [totalFiltered, setTotalFiltered] = useState(() => cachedOrders?.totalFiltered ?? 0)
  const [loading, setLoading] = useState(() => !hasPageCache(ordersCacheKey))
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [processing, setProcessing] = useState<string | null>(null)
  const [detailOrder, setDetailOrder] = useState<VendorOrder | null>(null)
  const [tracking, setTracking] = useState<any>(null)
  const [acceptCandidate, setAcceptCandidate] = useState<VendorOrder | null>(null)
  const [selfShipOrder, setSelfShipOrder] = useState<VendorOrder | null>(null)
  const [easyShipOrder, setEasyShipOrder] = useState<VendorOrder | null>(null)
  const [selfShipping, setSelfShipping] = useState({
    courier_partner_name: "",
    tracking_source: "manual" as "shiprocket" | "carrier_api" | "manual",
    awb: "",
    packing_info: "",
    tracking_url: "",
  })

  const replaceOrder = useCallback((next: VendorOrder) => {
    setOrders((current) => current.map((order) => (order.id === next.id ? next : order)))
  }, [])

  useEffect(() => {
    const id = window.setTimeout(() => setSearchDebounced(search.trim()), 300)
    return () => window.clearTimeout(id)
  }, [search])

  const loadOrders = useCallback(async () => {
    const cacheKey = pageCacheKey("orders", {
      stage: selectedStage,
      page,
      q: searchDebounced || undefined,
    })
    const cached = peekPageCache<OrdersCachePayload>(cacheKey)
    if (cached) {
      setOrders(cached.orders)
      setStageCounts(cached.stageCounts)
      setTotalFiltered(cached.totalFiltered)
      setLoading(false)
    } else {
      setLoading(true)
    }

    try {
      const data = await vendorOrdersApi.list({
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
        stage: selectedStage === "total" ? undefined : selectedStage,
        q: searchDebounced || undefined,
      })
      const nextOrders = data?.orders || []
      const nextCounts = data?.counts
        ? {
            total: Number(data.counts.total) || 0,
            to_accept: Number(data.counts.to_accept) || 0,
            to_pack: Number(data.counts.to_pack) || 0,
            to_dispatch: Number(data.counts.to_dispatch) || 0,
            in_transit: Number(data.counts.in_transit) || 0,
            delivered: Number(data.counts.delivered) || 0,
            cancelled: Number(data.counts.cancelled) || 0,
          }
        : {
            total: 0,
            to_accept: 0,
            to_pack: 0,
            to_dispatch: 0,
            in_transit: 0,
            delivered: 0,
            cancelled: 0,
          }
      const nextTotal =
        typeof data?.count === "number" ? data.count : nextOrders.length

      setOrders(nextOrders)
      setStageCounts(nextCounts)
      setTotalFiltered(nextTotal)
      writePageCache(cacheKey, {
        orders: nextOrders,
        stageCounts: nextCounts,
        totalFiltered: nextTotal,
      } satisfies OrdersCachePayload)
      setError(null)
    } catch (e: any) {
      if (e.status === 403) {
        router.push("/pending")
        return
      }
      setError(e?.message || "Failed to load orders")
    } finally {
      setLoading(false)
    }
  }, [router, page, selectedStage, searchDebounced])

  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await loadOrders()
    } finally {
      setRefreshing(false)
    }
  }, [loadOrders])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const { requireVendorSession } = await import("@/lib/vendor-auth-client")
      const ok = await requireVendorSession((path) => router.replace(path))
      if (cancelled || !ok) return
      void loadOrders()
    })()
    return () => {
      cancelled = true
    }
  }, [router, loadOrders])

  useVendorLive({
    onInvalidate: () => {
      void loadOrders()
    },
  })

  useEffect(() => {
    setPage(1)
  }, [selectedStage, searchDebounced])

  useEffect(() => {
    const stageParam = searchParams.get("stage")
    if (!stageParam) return
    if (!stageConfig.some((item) => item.key === stageParam)) return
    setSelectedStage(stageParam as StageFilter)
  }, [searchParams])

  const counts = stageCounts
  const visibleOrders = useMemo(() => {
    if (selectedStage === "total") return orders
    if (selectedStage === "cancelled") return orders.filter((order) => isCancelledOrder(order))
    return orders.filter((order) => !isCancelledOrder(order))
  }, [orders, selectedStage])
  const displayTotal =
    selectedStage === "total"
      ? totalFiltered
      : Math.min(totalFiltered, visibleOrders.length)
  const pageCount = Math.max(1, Math.ceil(displayTotal / PAGE_SIZE))

  const openDetails = useCallback(async (order: VendorOrder, withTracking = false) => {
    setDetailOrder(order)
    setTracking(null)
    setProcessing(`detail:${order.id}`)

    const mergeSettlement = (prev: VendorOrder, next: VendorOrder): VendorOrder => {
      const prevTaxable = Number(prev.settlement?.taxable_amount ?? prev.taxable_amount ?? 0)
      const nextTaxable = Number(next.settlement?.taxable_amount ?? next.taxable_amount ?? 0)
      const prevGst = Number(prev.settlement?.gst_amount ?? prev.gst_amount ?? 0)
      const nextGst = Number(next.settlement?.gst_amount ?? next.gst_amount ?? 0)
      // Don't let a weak detail/track payload wipe a good settlement already on screen
      if ((prevTaxable > 0 || prevGst > 0) && nextTaxable <= 0 && nextGst <= 0) {
        return {
          ...next,
          settlement: prev.settlement ?? next.settlement,
          taxable_amount: prev.taxable_amount ?? next.taxable_amount,
          gst_amount: prev.gst_amount ?? next.gst_amount,
          tcs_amount: prev.tcs_amount ?? next.tcs_amount,
          tds_amount: prev.tds_amount ?? next.tds_amount,
          commission_amount: prev.commission_amount ?? next.commission_amount,
        }
      }
      return next
    }

    try {
      // Always refetch detail so GST / settlement use product tax metadata
      const data = await vendorOrdersApi.get(order.id)
      const nextOrder = mergeSettlement(order, (data?.order || order) as VendorOrder)
      replaceOrder(nextOrder)
      setDetailOrder(nextOrder)

      const workflow = nextOrder.vendor_workflow
      const shouldTrack =
        withTracking ||
        (workflow?.shipping_method === "easy" &&
          Boolean(workflow.shiprocket_awb || workflow.tracking_number))
      if (shouldTrack) {
        setProcessing(`track:${order.id}`)
        try {
          const trackData = await vendorOrdersApi.track(order.id)
          const tracked = mergeSettlement(nextOrder, trackData.order as VendorOrder)
          replaceOrder(tracked)
          setDetailOrder(tracked)
          setTracking(trackData.tracking)
        } catch (e: any) {
          setTracking({ error: e?.message || "Tracking is unavailable" })
        }
      }
    } catch (e: any) {
      // Keep list payload if detail fetch fails
      console.warn("Failed to refresh order detail:", e?.message || e)
    } finally {
      setProcessing(null)
    }
  }, [replaceOrder])

  useEffect(() => {
    openedFocusOrderId.current = null
  }, [focusOrderId])

  useEffect(() => {
    if (!focusOrderId || loading || openedFocusOrderId.current === focusOrderId) return

    const focusedOrder = orders.find((order) => order.id === focusOrderId)
    if (!focusedOrder) return

    openedFocusOrderId.current = focusOrderId
    void openDetails(focusedOrder)
  }, [focusOrderId, loading, openDetails, orders])

  useEffect(() => {
    if (loading || detailOrder || focusOrderId || typeof window === "undefined") return
    const updated = orders.find((order) => {
      const at = order.order_update_notice?.at
      return at && !window.localStorage.getItem(`vendor-order-update:${order.id}:${at}`)
    })
    if (!updated?.order_update_notice?.at) return
    window.localStorage.setItem(`vendor-order-update:${updated.id}:${updated.order_update_notice.at}`, "seen")
    void openDetails(updated)
  }, [orders, loading, detailOrder, focusOrderId, openDetails])

  const acceptOrder = async (order: VendorOrder) => {
    setProcessing(`accept:${order.id}`)
    try {
      const data = await vendorOrdersApi.accept(order.id)
      replaceOrder(data.order)
      setSelectedStage("to_pack")
      setAcceptCandidate(null)
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to accept order")
    } finally {
      setProcessing(null)
    }
  }

  const openEasyShipping = async (order: VendorOrder) => {
    setEasyShipOrder(order)
    setError(null)
  }

  const chooseEasyShipping = async () => {
    if (!easyShipOrder) return
    setProcessing(`easy:${easyShipOrder.id}`)
    try {
      // Intent only — admin can book the courier immediately in Packet Booking.
      const data = await vendorOrdersApi.chooseEasyShipping(easyShipOrder.id, {})
      replaceOrder(data.order)
      setEasyShipOrder(null)
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to choose Easy Shipping")
    } finally {
      setProcessing(null)
    }
  }

  const submitSelfShipping = async () => {
    if (!selfShipOrder) return
    setProcessing(`self:${selfShipOrder.id}`)
    try {
      const data = await vendorOrdersApi.chooseSelfShipping(selfShipOrder.id, {
        courier_partner_name: selfShipping.courier_partner_name.trim(),
        tracking_source: selfShipping.tracking_source,
        awb: selfShipping.awb.trim(),
        packing_info: selfShipping.packing_info.trim(),
        tracking_url: selfShipping.tracking_url.trim() || undefined,
      })
      replaceOrder(data.order)
      setSelfShipOrder(null)
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to save self shipping")
    } finally {
      setProcessing(null)
    }
  }

  const generateInvoice = async (order: VendorOrder) => {
    setProcessing(`invoice:${order.id}`)
    try {
      const blob = await vendorOrdersApi.generateInvoice(order.id)
      if (!(blob instanceof Blob) || blob.size < 64 || !/pdf/i.test(blob.type || "application/pdf")) {
        throw new Error("Invoice PDF was empty or invalid — try again")
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `Invoice-${order.display_id || order.id}.pdf`
      link.rel = "noopener"
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Keep the object URL briefly so the download can start before revoke.
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)

      replaceOrder({
        ...order,
        vendor_workflow: {
          ...(order.vendor_workflow || {}),
          invoice_generated_at:
            order.vendor_workflow?.invoice_generated_at || new Date().toISOString(),
        },
      })
    } catch (e: any) {
      setError(e?.message || "Failed to generate invoice")
    } finally {
      setProcessing(null)
    }
  }

  const downloadPackingLabel = async (order: VendorOrder) => {
    if (!isEasyShipBooked(order.vendor_workflow)) {
      setError("Packing label is not available until the admin books this packet")
      return
    }
    setProcessing(`label:${order.id}`)
    setError(null)
    try {
      const { blob, filename } = await vendorOrdersApi.downloadPackingLabel(order.id)
      if (!(blob instanceof Blob) || blob.size < 64) {
        throw new Error("Packing label PDF was empty — try again")
      }
      const header = new Uint8Array(await blob.slice(0, 1024).arrayBuffer())
      if (!new TextDecoder("latin1").decode(header).includes("%PDF-")) {
        throw new Error("The courier platform did not return a packing label PDF — try again")
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = filename || `Packing-Label-${order.display_id || order.id}.pdf`
      link.rel = "noopener"
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (e: any) {
      setError(e?.message || "Failed to download packing label")
    } finally {
      setProcessing(null)
    }
  }

  const packingLabelButton = (order: VendorOrder) => {
    const workflow = order.vendor_workflow || {}
    if (workflow.shipping_method !== "easy") return null
    const booked = isEasyShipBooked(workflow)
    const busy = processing?.endsWith(order.id)
    return (
      <ActionButton
        icon={<Printer size={14} />}
        label={
          processing === `label:${order.id}`
            ? "…"
            : booked
              ? "Packing label"
              : "Label unavailable"
        }
        title={
          booked
            ? `Download packing label from ${easyProviderLabel(workflow)}`
            : workflow.easy_booking_status === "cancelled"
              ? "Packing label is not available because the courier booking was cancelled"
              : "Packing label will be available after the admin books this packet"
        }
        disabled={busy || !booked}
        onClick={() => void downloadPackingLabel(order)}
      />
    )
  }

  const markReadyToDispatch = async (order: VendorOrder) => {
    setProcessing(`rtd:${order.id}`)
    try {
      const data = await vendorOrdersApi.markReadyToDispatch(order.id)
      replaceOrder(data.order)
      const stage = data.order?.vendor_stage
      // Easy: stay on To Dispatch until admin books courier
      if (stage === "delivered") setSelectedStage("delivered")
      else if (stage === "to_dispatch") setSelectedStage("to_dispatch")
      else if (stage === "in_transit") setSelectedStage("in_transit")
      else setSelectedStage("to_dispatch")
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to mark RTD")
    } finally {
      setProcessing(null)
    }
  }

  const markDispatched = async (order: VendorOrder) => {
    setProcessing(`dispatch:${order.id}`)
    try {
      const data = await vendorOrdersApi.markDispatched(order.id)
      replaceOrder(data.order)
      setSelectedStage("in_transit")
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to dispatch order")
    } finally {
      setProcessing(null)
    }
  }

  const markDelivered = async (order: VendorOrder) => {
    const confirmation = window.prompt(
      "Optional: enter courier POD / delivery reference / OTP note (or leave blank)",
      ""
    )
    if (confirmation === null) return

    setProcessing(`delivered:${order.id}`)
    try {
      const data = await vendorOrdersApi.markDelivered(order.id, {
        delivery_confirmation: confirmation.trim() || undefined,
      })
      replaceOrder(data.order)
      setSelectedStage("delivered")
      notifyVendorDataChanged()
    } catch (e: any) {
      setError(e?.message || "Failed to mark order delivered")
    } finally {
      setProcessing(null)
    }
  }

  const renderAction = (order: VendorOrder) => {
    const workflow = order.vendor_workflow || {}
    const busy = processing?.endsWith(order.id)
    const hasShipping = Boolean(workflow.shipping_method)
    const hasInvoice = Boolean(workflow.invoice_generated_at)

    if (isCancelledOrder(order) || selectedStage === "cancelled" || selectedStage === "total") {
      return <ActionButton icon={<Eye size={14} />} label="View" onClick={() => void openDetails(order)} />
    }

    if (selectedStage === "to_accept") {
      if (order.acceptance_deadline_at && new Date(order.acceptance_deadline_at).getTime() <= Date.now())
        return <ActionButton icon={<Eye size={14} />} label="Overdue · View" onClick={() => void openDetails(order)} />
      return (
        <ActionButton
          icon={<CheckCircle2 size={14} />}
          label={busy ? "Accepting" : "Accept"}
          disabled={busy}
          onClick={() => setAcceptCandidate(order)}
        />
      )
    }

    if (selectedStage === "to_pack") {
      const isEasy = workflow.shipping_method === "easy"
      const easyBooked = Boolean(workflow.shiprocket_awb || workflow.easy_booking_status === "booked")
      const methodLabel = isEasy
        ? easyBooked
          ? workflow.easy_courier_partner
            ? `Easy · ${workflow.easy_courier_partner}`
            : "Easy · Courier booked"
          : workflow.easy_courier_partner
            ? `Easy · Pref ${workflow.easy_courier_partner}`
            : "Easy · Awaiting admin booking"
        : workflow.self_courier_partner
          ? `Self · ${workflow.self_courier_partner}`
          : "Self Shipping"

      return (
        <div className="flex w-full min-w-0 flex-col gap-1.5">
          {hasShipping ? (
            <>
              <Text size="xsmall" className="truncate text-ui-fg-subtle" title={methodLabel}>
                {methodLabel}
              </Text>
              {/* Invoice stays available after first generate — do not swap it for RTD. */}
              <div className="grid grid-cols-2 gap-1.5">
                <ActionButton
                  icon={<FileText size={14} />}
                  label={processing === `invoice:${order.id}` ? "…" : "Invoice"}
                  disabled={busy}
                  onClick={() => void generateInvoice(order)}
                />
                <ActionButton
                  icon={<Eye size={14} />}
                  label="View"
                  disabled={busy}
                  onClick={() => void openDetails(order)}
                />
              </div>
              {packingLabelButton(order)}
              {hasInvoice ? (
                <ActionButton
                  icon={<Truck size={14} />}
                  label={processing === `rtd:${order.id}` ? "…" : "RTD"}
                  disabled={busy}
                  active
                  onClick={() => void markReadyToDispatch(order)}
                />
              ) : (
                <Text size="xsmall" className="text-ui-fg-muted">
                  Generate invoice, then RTD
                </Text>
              )}
            </>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <ActionButton
                icon={<Truck size={14} />}
                label="Easy"
                disabled={busy}
                onClick={() => void openEasyShipping(order)}
              />
              <ActionButton
                icon={<PackageCheck size={14} />}
                label="Self"
                disabled={busy}
                onClick={() => {
                  setSelfShipOrder(order)
                  setSelfShipping({
                    courier_partner_name: workflow.self_courier_partner || "",
                    tracking_source: workflow.self_tracking_source || "manual",
                    awb: workflow.self_awb || "",
                    packing_info: workflow.self_packing_info || "",
                    tracking_url: workflow.tracking_url || "",
                  })
                }}
              />
            </div>
          )}
        </div>
      )
    }

    if (selectedStage === "to_dispatch") {
      const isEasy = workflow.shipping_method === "easy"
      const easyBooked = Boolean(workflow.shiprocket_awb || workflow.easy_booking_status === "booked")

      if (isEasy && !easyBooked) {
        return (
          <div className="flex w-full min-w-0 flex-col gap-1.5">
            <Text size="xsmall" className="text-amber-700">
              Waiting for admin to book courier
            </Text>
            <ActionButton
              icon={<Eye size={14} />}
              label="View"
              disabled={busy}
              onClick={() => void openDetails(order)}
            />
            {packingLabelButton(order)}
          </div>
        )
      }

      if (isEasy && easyBooked) {
        return (
          <div className="flex w-full min-w-0 flex-col gap-1.5">
            <Text size="xsmall" className="truncate text-emerald-700" title={workflow.easy_courier_partner || ""}>
              Courier booked
              {workflow.easy_courier_partner ? ` · ${workflow.easy_courier_partner}` : ""}
              {workflow.shiprocket_awb ? ` · ${workflow.shiprocket_awb}` : ""}
            </Text>
            <div className="grid grid-cols-2 gap-1.5">
              <ActionButton
                icon={<FileText size={14} />}
                label={processing === `invoice:${order.id}` ? "…" : "Invoice"}
                disabled={busy}
                onClick={() => void generateInvoice(order)}
              />
              {packingLabelButton(order)}
            </div>
            <ActionButton
              icon={<Truck size={14} />}
              label="Track"
              disabled={busy}
              onClick={() => void openDetails(order, true)}
            />
          </div>
        )
      }

      // Self-ship: Confirm ship advances to In Transit
      return (
        <div className="grid w-full grid-cols-2 gap-1.5">
          <ActionButton
            icon={<Truck size={14} />}
            label={busy ? "…" : "Confirm ship"}
            disabled={busy}
            onClick={() => void markDispatched(order)}
          />
          <ActionButton
            icon={<Eye size={14} />}
            label="Track"
            disabled={busy}
            onClick={() => void openDetails(order, true)}
          />
        </div>
      )
    }

    const isSelfShip = workflow.shipping_method === "self"
    const showDelivered =
      isSelfShip &&
      (selectedStage === "in_transit" || order.vendor_stage === "in_transit") &&
      order.vendor_stage !== "delivered"

    if (showDelivered) {
      return (
        <div className="grid w-full grid-cols-2 gap-1.5">
          <ActionButton
            icon={<CheckCircle2 size={14} />}
            label={busy ? "…" : "Delivered"}
            disabled={busy}
            onClick={() => void markDelivered(order)}
          />
          <ActionButton
            icon={<Truck size={14} />}
            label="Track"
            disabled={busy}
            onClick={() => void openDetails(order, true)}
          />
        </div>
      )
    }

    if (workflow.shipping_method === "easy") {
      return (
        <div className="grid w-full grid-cols-2 gap-1.5">
          {packingLabelButton(order)}
          <ActionButton
            icon={<Truck size={14} />}
            label={order.vendor_stage === "delivered" ? "Details" : "Track"}
            disabled={busy}
            onClick={() => void openDetails(order, true)}
          />
        </div>
      )
    }

    return (
      <ActionButton
        icon={<Truck size={14} />}
        label={order.vendor_stage === "delivered" ? "Details" : "Track"}
        disabled={busy}
        onClick={() => void openDetails(order, true)}
      />
    )
  }

  let content

  if (loading && orders.length === 0) {
    content = <PageSkeleton label="Loading orders..." stats={6} rows={8} cols={6} showAction />
  } else if (error && orders.length === 0) {
    content = (
      <Container className="mx-auto max-w-7xl p-4 md:p-6">
        <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-6">
          <Text className="text-ui-fg-error">{error}</Text>
        </div>
      </Container>
    )
  } else {
    content = (
      <Container className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
        <PageHeader
          title="Orders"
          description="Accept, pack, dispatch, and track customer orders for your catalog."
          actions={
            <Button
              variant="secondary"
              disabled={refreshing || loading}
              className="transition-transform active:scale-[0.98]"
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
              Refresh
            </Button>
          }
        />

        {error && (
          <div className="animate-fade-in-up rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3">
            <Text size="small" className="text-ui-fg-error">
              {error}
            </Text>
          </div>
        )}

        {counts.total === 0 && orders.length === 0 ? (
          <EmptyState
            accent="oweg"
            icon={<Truck />}
            title="No orders yet"
            description="When customers place an order for your products, they will show up here."
            primaryAction={{ label: "View products", onClick: () => router.push("/products") }}
            secondaryAction={{ label: "Go to dashboard", onClick: () => router.push("/dashboard") }}
          />
        ) : (
          <>
            <div
              className="oweg-stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7"
              style={{ animationDelay: "40ms" }}
            >
              {stageConfig.map((item) => {
                const active = selectedStage === item.key
                const count = counts[item.key]
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setSelectedStage(item.key)
                      setPage(1)
                      const params = new URLSearchParams(searchParams.toString())
                      if (item.key === "total") {
                        params.delete("stage")
                      } else {
                        params.set("stage", item.key)
                      }
                      const qs = params.toString()
                      router.replace(qs ? `/orders?${qs}` : "/orders")
                    }}
                    className={clx(
                      "rounded-xl border bg-ui-bg-base p-4 text-left transition-all duration-300 ease-out",
                      "hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99]",
                      active
                        ? "border-oweg-500/50 shadow-sm ring-2 ring-oweg-500/15"
                        : item.tone
                    )}
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span
                        className={clx(
                          "flex h-9 w-9 items-center justify-center rounded-lg transition-colors",
                          item.iconTone
                        )}
                      >
                        {item.icon}
                      </span>
                      <Text className="text-2xl font-semibold tabular-nums tracking-tight">
                        {count}
                      </Text>
                    </div>
                    <Text weight="plus" className="text-sm">
                      {item.label}
                    </Text>
                    <Text size="small" className="mt-0.5 text-ui-fg-subtle">
                      {item.subtext}
                    </Text>
                  </button>
                )
              })}
            </div>

            <section
              className="animate-fade-in-up-slow space-y-3"
              style={{ animationDelay: "120ms" }}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <Heading level="h2" className="text-lg tracking-tight">
                      Order summary
                    </Heading>
                    {selectedStage !== "total" ? (
                      <span className="rounded-full bg-ui-bg-subtle px-2 py-0.5 text-xs text-ui-fg-subtle ring-1 ring-ui-border-base/70">
                        {stageConfig.find((s) => s.key === selectedStage)?.label}
                      </span>
                    ) : null}
                  </div>
                  <Text size="small" className="mt-0.5 text-ui-fg-subtle">
                    {displayTotal} order{displayTotal === 1 ? "" : "s"} in this view
                  </Text>
                </div>
                <div className="relative w-full sm:max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ui-fg-muted" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Search order, customer, product..."
                    className="h-10 w-full rounded-lg border border-ui-border-base/70 bg-ui-bg-base pl-9 pr-3 text-sm outline-none transition-all duration-200 placeholder:text-ui-fg-muted focus:border-oweg-500/40 focus:ring-2 focus:ring-oweg-500/10"
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-ui-border-base/70 bg-ui-bg-base shadow-sm shadow-oweg-500/[0.03]">
                <div className="min-w-[920px]">
                <div className="sticky top-0 z-10 hidden border-b border-ui-border-base/70 bg-ui-bg-subtle/80 px-4 py-3 backdrop-blur-sm md:grid md:grid-cols-[88px_96px_minmax(0,1.4fr)_100px_88px_112px_minmax(168px,1fr)] md:gap-3">
                  {["Date", "Order", "Product", "Amount", "Payment", "Status", "Action"].map(
                    (heading) => (
                      <Text
                        key={heading}
                        size="small"
                        weight="plus"
                        className="text-[11px] uppercase tracking-wide text-ui-fg-muted"
                      >
                        {heading}
                      </Text>
                    )
                  )}
                </div>

                {visibleOrders.length === 0 ? (
                  <div className="flex flex-col items-center px-6 py-14 text-center">
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-ui-bg-subtle text-ui-fg-muted ring-1 ring-ui-border-base">
                      <Search size={20} />
                    </div>
                    <Text weight="plus" className="text-ui-fg-base">
                      No orders match
                    </Text>
                    <Text size="small" className="mt-1 max-w-sm text-ui-fg-subtle">
                      Try another stage filter or clear the search to see all orders again.
                    </Text>
                    <Button
                      variant="secondary"
                      className="mt-4"
                      onClick={() => {
                        setSearch("")
                        setSelectedStage("total")
                        setPage(1)
                        const params = new URLSearchParams(searchParams.toString())
                        params.delete("stage")
                        const qs = params.toString()
                        router.replace(qs ? `/orders?${qs}` : "/orders")
                      }}
                    >
                      Clear filters
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-ui-border-base/60">
                    {visibleOrders.map((order) => {
                      const products =
                        order.product_names ||
                        order.items?.map((item) => item.title) ||
                        []
                      const productLabel = products.join(", ") || "N/A"
                      const itemCount =
                        order.items?.reduce((sum, item) => sum + (item.quantity || 0), 0) ||
                        products.length ||
                        0

                      return (
                        <div
                          key={order.id}
                          className="group grid grid-cols-1 gap-3 px-4 py-3.5 transition-all duration-200 hover:bg-ui-bg-subtle/70 md:grid-cols-[88px_96px_minmax(0,1.4fr)_100px_88px_112px_minmax(168px,1fr)] md:items-center md:gap-3"
                        >
                          <div>
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Date
                            </Text>
                            <Text size="small" className="tabular-nums text-ui-fg-subtle">
                              {formatDate(order.created_at)}
                            </Text>
                          </div>

                          <div>
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Order
                            </Text>
                            <OrderIdCell
                              order={order}
                              clickable
                              onOpen={() => void openDetails(order)}
                            />
                          </div>

                          <div className="min-w-0">
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Product
                            </Text>
                            <Text
                              size="small"
                              weight="plus"
                              className="truncate"
                              title={productLabel}
                            >
                              {productLabel}
                            </Text>
                            <Text size="xsmall" className="mt-0.5 text-ui-fg-muted">
                              {itemCount} item{itemCount === 1 ? "" : "s"}
                              {customerName(order) !== "N/A" &&
                              customerName(order) !== "Hidden after delivery"
                                ? ` · ${customerName(order)}`
                                : ""}
                            </Text>
                            <span
                              className="mt-1 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"
                              title={order.customer_reliability?.rating == null
                                ? "No completed order history yet"
                                : `${order.customer_reliability.returns_count} return(s), ${order.customer_reliability.replacements_count} replacement(s) across ${order.customer_reliability.eligible_orders} resolved order(s)`}
                            >
                              <Star size={12} fill="currentColor" />
                              {customerRatingLabel(order)}
                            </span>
                          </div>

                          <div>
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Amount
                            </Text>
                            <Text size="small" weight="plus" className="tabular-nums">
                              {formatCurrency(order.total, order.currency_code || "INR")}
                            </Text>
                          </div>

                          <div>
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Payment
                            </Text>
                            <PaymentBadge type={order.payment_type || "Prepaid"} />
                          </div>

                          <div>
                            <Text size="xsmall" className="mb-0.5 text-ui-fg-muted md:hidden">
                              Status
                            </Text>
                            <span
                              className={clx(
                                "inline-flex max-w-full truncate rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset",
                                stagePillClass(order.vendor_stage, isCancelledOrder(order))
                              )}
                              title={order.vendor_status_label}
                            >
                              {order.vendor_status_label}
                            </span>
                            {order.vendor_stage === "to_accept" && order.acceptance_deadline_at ? (
                              <Text size="xsmall" className="mt-1 text-ui-fg-muted">
                                Accept by {new Date(order.acceptance_deadline_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                              </Text>
                            ) : null}
                          </div>

                          <div className="min-w-0">{renderAction(order)}</div>
                        </div>
                      )
                    })}
                  </div>
                )}
                </div>
              </div>

              <div className="flex flex-col gap-2 text-ui-fg-muted sm:flex-row sm:items-center sm:justify-between">
                <Text size="small" className="tabular-nums">
                  Showing {visibleOrders.length ? (page - 1) * PAGE_SIZE + 1 : 0}–
                  {Math.min(page * PAGE_SIZE, displayTotal)} of {displayTotal}
                </Text>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-ui-border-base/70 bg-ui-bg-base transition hover:border-ui-border-strong hover:bg-ui-bg-subtle disabled:opacity-40"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <Text size="small" className="min-w-[5.5rem] text-center tabular-nums">
                    Page {page} of {pageCount}
                  </Text>
                  <button
                    type="button"
                    disabled={page >= pageCount}
                    onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-ui-border-base/70 bg-ui-bg-base transition hover:border-ui-border-strong hover:bg-ui-bg-subtle disabled:opacity-40"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {detailOrder && (
          <DetailsModal
            order={detailOrder}
            tracking={tracking}
            packingLabelBusy={processing === `label:${detailOrder.id}`}
            onDownloadPackingLabel={() => void downloadPackingLabel(detailOrder)}
            onClose={() => {
              setDetailOrder(null)
              setTracking(null)
            }}
          />
        )}

        {acceptCandidate && (
          <AcceptConfirmModal
            order={acceptCandidate}
            busy={processing === `accept:${acceptCandidate.id}`}
            onClose={() => setAcceptCandidate(null)}
            onConfirm={() => void acceptOrder(acceptCandidate)}
          />
        )}

        {selfShipOrder && (
          <SelfShippingModal
            order={selfShipOrder}
            form={selfShipping}
            busy={processing === `self:${selfShipOrder.id}`}
            onChange={setSelfShipping}
            onClose={() => setSelfShipOrder(null)}
            onSubmit={() => void submitSelfShipping()}
          />
        )}

        {easyShipOrder && (
          <EasyShippingModal
            order={easyShipOrder}
            busy={processing === `easy:${easyShipOrder.id}`}
            onClose={() => setEasyShipOrder(null)}
            onSubmit={() => void chooseEasyShipping()}
          />
        )}
      </Container>
    )
  }

  return <VendorShell>{content}</VendorShell>
}

function OrderIdCell({
  order,
  clickable,
  onOpen,
}: {
  order: VendorOrder
  clickable: boolean
  onOpen: () => void
}) {
  const idText = compactOrderId(order)
  const copyId = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    void navigator.clipboard?.writeText(order.id)
  }

  return (
    <div className="group flex min-w-0 items-center gap-1">
      <button
        type="button"
        disabled={!clickable}
        onClick={onOpen}
        title={clickable ? "Open order details" : `#${order.display_id || order.id}`}
        className={clx(
          "min-w-0 truncate rounded-md px-0.5 py-1 text-left text-sm font-semibold tabular-nums text-ui-fg-base transition-colors",
          clickable &&
            "hover:text-oweg-700 focus:outline-none focus:ring-2 focus:ring-oweg-500/20 dark:hover:text-oweg-300"
        )}
      >
        {idText}
      </button>
      <button
        type="button"
        title={`Copy full id (${order.id})`}
        onClick={copyId}
        className="rounded-md p-1 text-ui-fg-muted opacity-0 transition hover:bg-ui-bg-base-hover hover:text-ui-fg-base group-hover:opacity-100 focus:opacity-100"
      >
        <Copy size={13} />
      </button>
    </div>
  )
}

function PaymentBadge({ type }: { type: string }) {
  const prepaid = type.toLowerCase().includes("pre")
  return (
    <span
      className={clx(
        "inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        prepaid
          ? "bg-oweg-500/10 text-oweg-800 ring-oweg-500/20 dark:text-oweg-300"
          : "bg-ui-bg-subtle text-ui-fg-subtle ring-ui-border-base"
      )}
    >
      {type}
    </span>
  )
}

function ActionButton({
  icon,
  label,
  disabled,
  active,
  onClick,
  title,
}: {
  icon: ReactNode
  label: string
  disabled?: boolean
  active?: boolean
  onClick: () => void
  title?: string
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={clx(
        "inline-flex h-8 w-full min-w-0 items-center justify-center gap-1 rounded-lg border px-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.98]",
        active
          ? "border-oweg-500/40 bg-oweg-500/10 text-oweg-800 shadow-sm dark:text-oweg-300"
          : "border-ui-border-base/70 bg-ui-bg-base text-ui-fg-base hover:border-ui-border-strong hover:bg-ui-bg-subtle",
        disabled && "cursor-not-allowed opacity-50"
      )}
      title={title || label}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  )
}

function AcceptConfirmModal({
  order,
  busy,
  onClose,
  onConfirm,
}: {
  order: VendorOrder
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-ui-border-base bg-ui-bg-base shadow-xl">
        <div className="border-b border-ui-border-base px-5 py-4">
          <Heading level="h2" className="text-xl">Accept order?</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            Confirm that you want to move {compactOrderId(order)} to To Pack.
          </Text>
        </div>
        <div className="space-y-3 p-5">
          <InfoBlock
            title="Order"
            rows={[
              ["Order ID", order.id],
              ["Customer", customerName(order)],
              ["Contact", customerPhone(order)],
              ["Payment", order.payment_type || "Prepaid"],
            ]}
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-ui-border-base px-5 py-4">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={onConfirm} disabled={busy}>{busy ? "Accepting..." : "Confirm accept"}</Button>
        </div>
      </div>
    </div>
  )
}

function orderProgressSteps(stage: VendorStage) {
  const steps: Array<{ key: VendorStage | "placed"; label: string }> = [
    { key: "placed", label: "Placed" },
    { key: "to_accept", label: "Accept" },
    { key: "to_pack", label: "Pack / ship" },
    { key: "to_dispatch", label: "Dispatch" },
    { key: "in_transit", label: "In transit" },
    { key: "delivered", label: "Delivered" },
  ]
  const orderIndex: Record<string, number> = {
    placed: 0,
    to_accept: 1,
    to_pack: 2,
    to_dispatch: 3,
    in_transit: 4,
    delivered: 5,
  }
  const current = stage === "cancelled" ? -1 : (orderIndex[stage] ?? 1)
  return steps.map((step, index) => ({
    ...step,
    state: current === -1 ? "todo" : index < current ? "done" : index === current ? "current" : "todo",
  }))
}

function DetailsModal({
  order,
  tracking,
  onClose,
  packingLabelBusy,
  onDownloadPackingLabel,
}: {
  order: VendorOrder
  tracking: any
  onClose: () => void
  packingLabelBusy?: boolean
  onDownloadPackingLabel?: () => void
}) {
  const workflow = order.vendor_workflow || {}
  const currency = order.currency_code || "INR"
  const settlement = order.settlement
  const itemTotal = Number(order.total) || 0
  const taxable = Number(settlement?.taxable_amount ?? order.taxable_amount ?? 0)
  const gst = Number(settlement?.gst_amount ?? order.gst_amount ?? 0)
  const gstRate = Number(settlement?.gst_rate ?? 0)
  const commission = Number(settlement?.commission_amount ?? order.commission_amount ?? 0)
  const tcs = Number(settlement?.tcs_amount ?? order.tcs_amount ?? 0)
  const tds = Number(settlement?.tds_amount ?? order.tds_amount ?? 0)
  const forwardLogistic =
    workflow.shipping_method === "easy"
      ? Math.max(0, Number(workflow.easy_courier_rate) || 0)
      : 0
  const returnLogistic = Math.max(0, Number(workflow.return_courier_rate) || 0)
  const platformFee = Number(settlement?.platform_fee || 0)
  const platformGst = Number(settlement?.platform_gst || 0)
  const partnerFee = Number(settlement?.partner_commission || 0)
  const partnerGst = Number(settlement?.partner_gst || 0)
  const commissionGst = Number(settlement?.commission_gst || 0)
  const logisticFee = Number(settlement?.logistic_fee ?? forwardLogistic)
  const logisticGst = Number(settlement?.logistic_gst || 0)
  const customerShippingFee = Number(settlement?.customer_shipping_fee || 0)
  const customerShippingGst = Number(settlement?.customer_shipping_gst || 0)
  const customerShippingTotal = Number(settlement?.customer_shipping_total || 0)
  const returnFee = Number(settlement?.return_fee ?? returnLogistic)
  const returnGst = Number(settlement?.return_logistic_gst || 0)
  const feeLines = [
    { label: "Platform fee", value: platformFee + platformGst },
    { label: "Commission", value: commission + commissionGst },
    { label: "Partner fee", value: partnerFee + partnerGst },
    { label: "Logistic fees", value: logisticFee + logisticGst },
    { label: "Return logistics", value: returnFee + returnGst },
  ].filter((fee) => fee.value > 0)
  const marketplaceFee = Math.round(feeLines.reduce((sum, fee) => sum + fee.value, 0) * 100) / 100
  const payout = Math.max(
    0,
    Math.round(Number(settlement?.net_amount ?? taxable - commission - tcs - tds) * 100) / 100
  )
  const progress = orderProgressSteps(order.vendor_stage)
  const cancelled = isCancelledOrder(order)
  const stageBadge = cancelled
    ? {
        label: order.vendor_status_label || "Cancelled by admin",
        className: "bg-rose-100 text-rose-900 border-rose-200",
      }
    : order.vendor_stage === "to_accept"
      ? { label: order.acceptance_timed_out_at || (order.acceptance_deadline_at && new Date(order.acceptance_deadline_at).getTime() <= Date.now())
          ? "Acceptance overdue" : "Accept by deadline", className: "bg-amber-100 text-amber-900 border-amber-200" }
      : order.vendor_stage === "delivered"
        ? { label: "Delivered", className: "bg-emerald-100 text-emerald-900 border-emerald-200" }
        : { label: order.vendor_status_label || order.vendor_stage, className: "bg-ui-bg-subtle text-ui-fg-base border-ui-border-base" }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
      <div className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-ui-border-base bg-ui-bg-base shadow-xl">
        <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 border-b border-ui-border-base bg-ui-bg-base/95 px-5 py-4 backdrop-blur">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h2" className="text-xl md:text-2xl">
                Order {compactOrderId(order)}
              </Heading>
              <span className={clx("rounded-full border px-2.5 py-0.5 text-xs font-medium", stageBadge.className)}>
                {stageBadge.label}
              </span>
              {order.vendor_stage === "to_accept" && order.acceptance_deadline_at ? (
                <Text size="small" className="text-ui-fg-subtle">
                  Accept by {new Date(order.acceptance_deadline_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                </Text>
              ) : null}
              {order.order_update_notice ? (
                <span className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                  Order updated
                </span>
              ) : null}
            </div>
            <Text size="small" className="text-ui-fg-subtle">
              {formatDate(order.created_at)} · {order.payment_type || "Prepaid"} · {customerEmailDisplay(order)}
            </Text>
          </div>
          <Button variant="secondary" size="small" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="space-y-5 p-5">
          {order.order_update_notice ? (
            <div className="rounded-xl border border-blue-300 bg-blue-50 p-4 text-blue-950">
              <Text weight="plus">Order updated by OWEG admin</Text>
              <Text size="small" className="mt-1">
                {order.order_update_notice.previous_variant_title || "Previous variant"} → {order.order_update_notice.new_variant_title || order.items?.[0]?.variant_title || "Updated variant"}
                {order.order_update_notice.unit_price != null ? ` · ${formatCurrency(order.order_update_notice.unit_price, order.currency_code || "INR")} per item` : ""}
              </Text>
            </div>
          ) : null}
          {cancelled ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
              <Text weight="plus" className="text-sm text-rose-900">
                {order.cancellation_label || "Admin has cancelled this order."}
              </Text>
              {order.cancellation_note ? (
                <Text size="small" className="mt-1 text-rose-800">
                  Message from admin: {order.cancellation_note}
                </Text>
              ) : null}
              <Text size="small" className="mt-1 text-rose-700">
                {order.vendor_assignment_cancelled
                  ? "Do not pack or ship this item. The customer order continues with another seller."
                  : "Do not pack or ship this order. The customer has been notified."}
              </Text>
            </div>
          ) : null}
          {!cancelled && order.assignment_cancellations?.length ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900">
              <Text weight="plus">Admin cancelled an item assignment</Text>
              {order.assignment_cancellations.map(item => (
                <Text key={item.item_id} size="small" className="mt-1">
                  {item.title}{item.reason ? ` — ${item.reason}` : ""}
                </Text>
              ))}
            </div>
          ) : null}
          <div className="rounded-xl border border-ui-border-base/70 bg-ui-bg-subtle/20 p-4">
            <Text weight="plus" className="mb-3 text-sm">
              Order progress
            </Text>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {progress.map((step) => (
                <div
                  key={step.key}
                  className={clx(
                    "rounded-lg border px-2.5 py-2",
                    step.state === "done" && "border-emerald-500/30 bg-emerald-500/10",
                    step.state === "current" && "border-amber-500/40 bg-amber-500/10",
                    step.state === "todo" && "border-ui-border-base/60 bg-ui-bg-base"
                  )}
                >
                  <div className="mb-1 flex items-center gap-1.5">
                    <span
                      className={clx(
                        "h-2 w-2 rounded-full",
                        step.state === "done" && "bg-emerald-500",
                        step.state === "current" && "bg-amber-500",
                        step.state === "todo" && "bg-ui-fg-muted/40"
                      )}
                    />
                    <Text size="xsmall" className="text-ui-fg-muted uppercase tracking-wide">
                      {step.state === "done" ? "Done" : step.state === "current" ? "Now" : "Next"}
                    </Text>
                  </div>
                  <Text size="small" weight="plus">
                    {step.label}
                  </Text>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
            <div className="space-y-5">
              <div className="rounded-xl border border-ui-border-base/70 bg-ui-bg-base p-4">
                <Text weight="plus" className="mb-3">
                  Order items
                </Text>
                <div className="overflow-hidden rounded-lg border border-ui-border-base/70">
                  {(order.items || []).map((item) => (
                    <div
                      key={item.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-ui-border-base/70 px-3 py-3 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <Text size="small" weight="plus" className="truncate">
                          {item.title}
                        </Text>
                        <Text size="xsmall" className="mt-0.5 text-ui-fg-subtle">
                          {[item.variant_title, `Qty ${item.quantity}`].filter(Boolean).join(" · ")}
                        </Text>
                      </div>
                      <Text size="small" weight="plus" className="whitespace-nowrap">
                        {formatCurrency(Number(item.unit_price || 0) * Number(item.quantity || 1), currency)}
                      </Text>
                    </div>
                  ))}
                  {!(order.items || []).length && (
                    <div className="px-3 py-4">
                      <Text size="small" className="text-ui-fg-subtle">
                        No line items
                      </Text>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-ui-border-base/70 bg-ui-bg-base p-4">
                <Text weight="plus" className="mb-3">
                  Customer & delivery
                </Text>
                <div className="grid gap-3 sm:grid-cols-2">
                  <InfoMini label="Customer" value={customerName(order)} />
                  <InfoMini label="Contact" value={customerPhone(order)} />
                  <InfoMini label="Email" value={customerEmailDisplay(order)} />
                  <InfoMini
                    label="Payment"
                    value={`${order.payment_type || "Prepaid"}${order.payment_type === "PostPaid" ? "" : " · Paid online"}`}
                  />
                </div>
                <div className="mt-3 space-y-2">
                  <div>
                    <Text size="xsmall" className="text-ui-fg-muted">
                      Shipping address
                    </Text>
                    <Text size="small" className="mt-0.5 break-words">
                      {addressLineSafe(order, order.shipping_address)}
                    </Text>
                  </div>
                  <div>
                    <Text size="xsmall" className="text-ui-fg-muted">
                      Billing address
                    </Text>
                    <Text size="small" className="mt-0.5 break-words">
                      {addressLineSafe(order, order.billing_address)}
                    </Text>
                  </div>
                </div>
              </div>

              <InfoBlock
                title="Shipping"
                rows={[
                  [
                    "Method",
                    workflow.shipping_method === "easy"
                      ? "Easy Shipping"
                      : workflow.shipping_method === "self"
                        ? "Self Shipping"
                        : "Not selected",
                  ],
                  [
                    "Booking status",
                    workflow.shipping_method === "easy"
                      ? workflow.shiprocket_awb || workflow.easy_booking_status === "booked"
                        ? "Courier booked by admin"
                        : "Awaiting admin packet booking · RTD can follow"
                      : workflow.shipping_method === "self"
                        ? "Self ship"
                        : "N/A",
                  ],
                  [
                    "Booked through",
                    workflow.shipping_method === "easy"
                      ? easyProviderLabel(workflow)
                      : workflow.self_tracking_source === "shiprocket"
                        ? "Shiprocket"
                        : workflow.self_tracking_source === "carrier_api"
                          ? "Carrier API"
                          : workflow.shipping_method === "self"
                            ? "Manual"
                            : "N/A",
                  ],
                  [
                    "Courier",
                    workflow.shiprocket_awb || workflow.easy_booking_status === "booked"
                      ? workflow.easy_courier_partner ||
                        workflow.self_courier_partner ||
                        easyProviderLabel(workflow)
                      : workflow.easy_courier_partner
                        ? `Preferred · ${workflow.easy_courier_partner}`
                        : workflow.self_courier_partner ||
                          (workflow.shipping_method === "easy"
                            ? "Admin will assign"
                            : "N/A"),
                  ],
                  [
                    "AWB / Tracking",
                    workflow.tracking_number ||
                      workflow.shiprocket_awb ||
                      workflow.self_awb ||
                      (workflow.shipping_method === "easy"
                        ? "Awaiting admin booking"
                        : "N/A"),
                  ],
                  ["Tracking URL", workflow.tracking_url || "N/A"],
                  ...(workflow.shipping_method === "easy"
                    ? [
                        [
                          `${easyProviderLabel(workflow)} order`,
                          workflow.shiprocket_order_id ? String(workflow.shiprocket_order_id) : "N/A",
                        ] as [string, string],
                        [
                          `${easyProviderLabel(workflow)} shipment`,
                          workflow.shiprocket_shipment_id
                            ? String(workflow.shiprocket_shipment_id)
                            : "N/A",
                        ] as [string, string],
                        [
                          "Carrier status",
                          workflow.shiprocket_status || "N/A",
                        ] as [string, string],
                        ...(workflow.ndr_reason
                          ? [["NDR reason", String(workflow.ndr_reason)] as [string, string]]
                          : []),
                        ...(workflow.rto_status
                          ? [["RTO status", String(workflow.rto_status)] as [string, string]]
                          : []),
                        ...(workflow.cod_cash_collected_at
                          ? [["COD cash collected", String(workflow.cod_cash_collected_at)] as [string, string]]
                          : []),
                      ]
                    : [["Packing", workflow.self_packing_info || "N/A"] as [string, string]]),
                ]}
              />
              {workflow.shipping_method === "easy" && !cancelled ? (
                <div className="mt-3 space-y-1.5">
                  <div className="w-44">
                    <ActionButton
                      icon={<Printer size={14} />}
                      label={
                        packingLabelBusy
                          ? "…"
                          : isEasyShipBooked(workflow)
                            ? "Packing label"
                            : "Label unavailable"
                      }
                      title={
                        isEasyShipBooked(workflow)
                          ? `Download packing label from ${easyProviderLabel(workflow)}`
                          : workflow.easy_booking_status === "cancelled"
                            ? "Packing label is not available because the courier booking was cancelled"
                            : "Packing label will be available after the admin books this packet"
                      }
                      disabled={packingLabelBusy || !isEasyShipBooked(workflow)}
                      onClick={() => onDownloadPackingLabel?.()}
                    />
                  </div>
                  {!isEasyShipBooked(workflow) ? (
                    <Text size="xsmall" className="text-ui-fg-muted">
                      {workflow.easy_booking_status === "cancelled"
                        ? "The courier booking was cancelled, so the packing label is not available."
                        : "The packing label will be available after the admin books this packet."}
                    </Text>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="space-y-5">
              <div className="rounded-xl border border-ui-border-base/70 bg-gradient-to-b from-ui-bg-subtle/40 to-ui-bg-base p-4">
                <Text weight="plus" className="mb-1">
                  Payment summary
                </Text>
                <Text size="xsmall" className="mb-3 text-ui-fg-muted">
                  GST-inclusive catalog price split for settlement
                </Text>
                <div className="space-y-2 text-sm">
                  <SummaryRow label="Item total" value={formatCurrency(itemTotal, currency)} />
                  {customerShippingTotal > 0 ? (
                    <SummaryRow
                      label={`Customer shipping collected ₹${customerShippingTotal.toFixed(2)} (GST ₹${customerShippingGst.toFixed(2)} retained)`}
                      value={`+${formatCurrency(customerShippingFee, currency)}`}
                    />
                  ) : null}
                  <SummaryRow label="Taxable value" value={formatCurrency(taxable, currency)} />
                  <SummaryRow
                    label={gstRate > 0 ? `GST (${gstRate}%)` : "GST"}
                    value={formatCurrency(gst, currency)}
                    hint={
                      gst <= 0
                        ? "Set Tax Code / GST on the product to split GST from the inclusive price"
                        : undefined
                    }
                  />
                  <MarketplaceFeeBreakdown
                    currency={currency}
                    fees={feeLines}
                    marketplaceFee={marketplaceFee}
                  />
                  <SummaryRow label="TCS" value={`−${formatCurrency(tcs, currency)}`} muted />
                  <SummaryRow label="TDS" value={`−${formatCurrency(tds, currency)}`} muted />
                  <div className="my-2 border-t border-ui-border-base/70" />
                  <div className="flex items-center justify-between gap-3">
                    <Text weight="plus">Estimated payout</Text>
                    <Text weight="plus" className="text-base text-emerald-700">
                      {formatCurrency(payout, currency)}
                    </Text>
                  </div>
                </div>
                <Text size="xsmall" className="mt-3 leading-relaxed text-ui-fg-muted">
                  Payout uses the same settlement ledger as Payments: platform, commission,
                  partner, logistics and their GST, plus TCS and TDS.
                </Text>
              </div>

              <InfoBlock
                title="Order detail"
                rows={[
                  ["Order ID", order.id],
                  ["Display ID", compactOrderId(order)],
                  ["Status", order.vendor_status_label],
                  ["Created", formatDate(order.created_at)],
                  ...(cancelled
                    ? ([
                        [
                          "Cancelled by",
                          order.cancelled_by === "admin" ? "OWEG admin" : "Customer",
                        ],
                        ["Message from admin", order.cancellation_note || "—"],
                      ] as Array<[string, string]>)
                    : []),
                ]}
              />
            </div>
          </div>

          {tracking && <TrackingPanel tracking={tracking} />}
        </div>
      </div>
    </div>
  )
}

function MarketplaceFeeBreakdown({
  currency,
  fees,
  marketplaceFee,
}: {
  currency: string
  fees: Array<{ label: string; value: number }>
  marketplaceFee: number
}) {
  const [open, setOpen] = useState(false)

  return (
    <div className="rounded-lg border border-ui-border-base/60 bg-ui-bg-subtle/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-2.5 py-2 text-left transition hover:bg-ui-bg-subtle/70"
        aria-expanded={open}
      >
        <span className="inline-flex items-center gap-1.5">
          <ChevronDown
            size={14}
            className={clx(
              "text-ui-fg-muted transition-transform duration-200",
              open ? "rotate-0" : "-rotate-90"
            )}
          />
          <Text size="small" className="text-ui-fg-subtle">
            Marketplace fee
          </Text>
        </span>
        <Text size="small" className="tabular-nums text-ui-fg-subtle">
          −{formatCurrency(marketplaceFee, currency)}
        </Text>
      </button>

      {open ? (
        <div className="space-y-1.5 border-t border-ui-border-base/50 px-2.5 py-2">
          {fees.map((fee) => (
            <div key={fee.label} className="flex items-center justify-between gap-3 pl-5">
              <Text size="small" className="text-ui-fg-muted">
                {fee.label}
              </Text>
              <Text size="small" className="tabular-nums text-ui-fg-subtle">
                −{formatCurrency(fee.value, currency)}
              </Text>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SummaryRow({
  label,
  value,
  muted,
  hint,
}: {
  label: string
  value: string
  muted?: boolean
  hint?: string
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <Text size="small" className={muted ? "text-ui-fg-subtle" : "text-ui-fg-base"}>
          {label}
        </Text>
        <Text size="small" className={muted ? "text-ui-fg-subtle" : "text-ui-fg-base"}>
          {value}
        </Text>
      </div>
      {hint ? (
        <Text size="xsmall" className="mt-0.5 text-amber-700">
          {hint}
        </Text>
      ) : null}
    </div>
  )
}

function TrackingPanel({ tracking }: { tracking: any }) {
  const checkpoints = Array.isArray(tracking?.checkpoints) ? tracking.checkpoints : []
  const sourceLabel =
    tracking?.source === "carrier_api"
      ? "Carrier API"
      : tracking?.source === "shiprocket"
        ? "Shiprocket"
        : tracking?.source === "itl"
          ? "ITL"
          : tracking?.source === "easy_ship"
            ? "Easy Ship"
            : tracking?.source === "not_configured"
              ? "Not configured"
              : tracking?.source === "provider_error"
                ? "Provider error"
                : tracking?.source === "misconfigured"
                  ? "Misconfigured"
                  : "Manual"

  return (
    <div className="md:col-span-2 rounded-lg border border-ui-border-base/70 bg-ui-bg-subtle/30 p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Text weight="plus">Tracking Status</Text>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            {tracking?.source === "carrier_api" ||
            tracking?.source === "shiprocket" ||
            tracking?.source === "itl" ||
            tracking?.source === "easy_ship"
              ? tracking?.awb
                ? "Live status fetched from the configured tracking provider."
                : "Shipment created — waiting for AWB / tracking number from the courier."
              : "Self-shipping tracking needs a configured carrier API for live checkpoints (or use a tracking URL)."}
          </Text>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-ui-border-base/70 bg-ui-bg-base px-3 py-1 text-sm">
          <StatusDot variant={tracking?.status === "delivered" || tracking?.status === "cash_collected" ? "success" : tracking?.status === "ndr" || String(tracking?.status || "").startsWith("rto") ? "warning" : tracking?.status === "in_transit" || tracking?.status === "out_for_delivery" ? "info" : "warning"} />
          {tracking?.status_label || "Not shipped"}
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <InfoMini label="Courier" value={tracking?.courier_partner_name || "N/A"} />
        <InfoMini label="AWB / Tracking" value={tracking?.awb || "N/A"} />
        <InfoMini label="Tracking source" value={sourceLabel} />
      </div>

      {tracking?.ndr_reason && (
        <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2">
          <Text size="small" className="text-amber-800">
            NDR / exception: {String(tracking.ndr_reason).replace(/_/g, " ")}
          </Text>
        </div>
      )}

      {tracking?.error && (
        <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2">
          <Text size="small" className="text-amber-800">{tracking.error}</Text>
        </div>
      )}

      {tracking?.tracking_url && (
        <a
          href={tracking.tracking_url}
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-flex h-9 items-center justify-center rounded-lg border border-ui-border-base/70 bg-ui-bg-base px-3 text-sm font-medium text-ui-fg-base transition hover:border-ui-border-strong hover:bg-ui-bg-base-hover"
        >
          Open courier tracking page
        </a>
      )}

      {checkpoints.length > 0 ? (
        <div className="mt-4 space-y-3">
          {checkpoints.map((checkpoint: any, index: number) => (
            <div key={`${checkpoint?.date || index}-${checkpoint?.status || index}`} className="grid grid-cols-[14px_minmax(0,1fr)] gap-3">
              <span className="mt-1.5 h-2.5 w-2.5 rounded-full bg-oweg-500" />
              <div>
                <Text size="small" weight="plus">{checkpoint?.status || checkpoint?.activity || "Status update"}</Text>
                <Text size="small" className="text-ui-fg-subtle">
                  {[checkpoint?.date, checkpoint?.location].filter(Boolean).join(" - ") || "No timestamp"}
                </Text>
                {checkpoint?.activity && checkpoint.activity !== checkpoint.status && (
                  <Text size="small" className="mt-0.5 text-ui-fg-subtle">{checkpoint.activity}</Text>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Text size="small" className="mt-4 text-ui-fg-subtle">
          No live courier checkpoints are available yet.
        </Text>
      )}
    </div>
  )
}

function InfoMini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ui-border-base/70 bg-ui-bg-base p-3">
      <Text size="small" className="text-ui-fg-subtle">{label}</Text>
      <Text size="small" weight="plus" className="mt-1 break-words">{value}</Text>
    </div>
  )
}

function InfoBlock({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <div className="rounded-lg border border-ui-border-base/70 bg-ui-bg-subtle/20 p-4">
      <Text weight="plus" className="mb-3">{title}</Text>
      <div className="space-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[120px_minmax(0,1fr)] gap-3">
            <Text size="small" className="text-ui-fg-subtle">{label}</Text>
            <Text size="small" className="min-w-0 break-words">{value}</Text>
          </div>
        ))}
      </div>
    </div>
  )
}

function EasyShippingModal({
  order,
  busy,
  onClose,
  onSubmit,
}: {
  order: VendorOrder
  busy: boolean
  onClose: () => void
  onSubmit: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-ui-border-base bg-ui-bg-base shadow-xl">
        <div className="border-b border-ui-border-base px-5 py-4">
          <Heading level="h2" className="text-xl">
            Choose Easy Shipping
          </Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            {compactOrderId(order)}
          </Text>
        </div>
        <div className="space-y-3 px-5 py-4">
          <Text size="small" className="text-ui-fg-base">
            Confirm Easy Shipping for this order. You do not book the courier here.
          </Text>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ui-fg-subtle">
            <li>OWEG admin can review addresses and book the courier immediately</li>
            <li>Generate the invoice, then mark RTD when the packet is ready</li>
            <li>You will see courier + AWB once booking is done</li>
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-ui-border-base px-5 py-4">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={busy} isLoading={busy}>
            {busy ? "Saving…" : "Confirm Easy Shipping"}
          </Button>
        </div>
      </div>
    </div>
  )
}

function SelfShippingModal({
  order,
  form,
  busy,
  onChange,
  onClose,
  onSubmit,
}: {
  order: VendorOrder
  form: {
    courier_partner_name: string
    tracking_source: "shiprocket" | "carrier_api" | "manual"
    awb: string
    packing_info: string
    tracking_url: string
  }
  busy: boolean
  onChange: (next: {
    courier_partner_name: string
    tracking_source: "shiprocket" | "carrier_api" | "manual"
    awb: string
    packing_info: string
    tracking_url: string
  }) => void
  onClose: () => void
  onSubmit: () => void
}) {
  const setField = (key: keyof typeof form, value: string) => onChange({ ...form, [key]: value })
  const complete =
    form.courier_partner_name.trim() &&
    form.awb.trim() &&
    form.packing_info.trim() &&
    (form.tracking_source !== "manual" || form.tracking_url.trim())

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-xl border border-ui-border-base bg-ui-bg-base shadow-xl">
        <div className="border-b border-ui-border-base px-5 py-4">
          <Heading level="h2" className="text-xl">Self Shipping</Heading>
          <Text size="small" className="text-ui-fg-subtle">{compactOrderId(order)}</Text>
          <Text size="small" className="mt-2 text-ui-fg-subtle">
            Like Amazon: enter courier + tracking ID, then RTD. Order moves to{" "}
            <strong>To Dispatch</strong>. Click Confirm ship when the courier picks it up to move
            to In Transit.
          </Text>
        </div>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto p-5">
          <Field
            label="Courier partner name"
            value={form.courier_partner_name}
            placeholder="e.g. Delhivery, BlueDart, Shiprocket"
            onChange={(value) => setField("courier_partner_name", value)}
          />
          <label className="block">
            <Text size="small" weight="plus" className="mb-1.5">Booked through</Text>
            <select
              value={form.tracking_source}
              onChange={(event) => setField("tracking_source", event.target.value as "shiprocket" | "carrier_api" | "manual")}
              className="h-10 w-full rounded-lg border border-ui-border-base/70 bg-ui-bg-base px-3 text-sm outline-none focus:border-ui-border-strong"
            >
              <option value="manual">Manual / tracking link (Mark Delivered when arrived)</option>
              <option value="carrier_api">Direct carrier API (auto status)</option>
              <option value="shiprocket">Shiprocket aggregator (only if you use Shiprocket)</option>
            </select>
          </label>
          <Field
            label="AWB / Tracking ID"
            value={form.awb}
            placeholder="123-456-789"
            onChange={(value) => setField("awb", value)}
          />
          <Field
            label="Tracking URL (optional — auto-filled for known couriers)"
            value={form.tracking_url}
            placeholder="https://www.delhivery.com/track/package/…"
            onChange={(value) => setField("tracking_url", value)}
          />
          <label className="block">
            <Text size="small" weight="plus" className="mb-1.5">Packing info</Text>
            <textarea
              value={form.packing_info}
              onChange={(e) => setField("packing_info", e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-ui-border-base/70 bg-ui-bg-base px-3 py-2 text-sm outline-none focus:border-ui-border-strong"
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-ui-border-base px-5 py-4">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={onSubmit} disabled={busy || !complete}>{busy ? "Saving..." : "Save tracking"}</Button>
        </div>
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  type = "text",
  placeholder,
  onChange,
}: {
  label: string
  value: string
  type?: string
  placeholder?: string
  onChange: (value: string) => void
}) {
  return (
    <label className="block">
      <Text size="small" weight="plus" className="mb-1.5">{label}</Text>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-ui-border-base/70 bg-ui-bg-base px-3 text-sm outline-none placeholder:text-ui-fg-muted focus:border-ui-border-strong"
      />
    </label>
  )
}

const VendorOrdersPage = () => (
  <Suspense fallback={<VendorShell><PageSkeleton label="Loading orders..." stats={6} rows={8} cols={6} showAction /></VendorShell>}>
    <VendorOrdersContent />
  </Suspense>
)

export default VendorOrdersPage
