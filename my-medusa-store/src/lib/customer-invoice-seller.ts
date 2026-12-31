export type InvoiceVendorLike = {
  store_name?: string | null
  name?: string | null
  store_address?: string | null
  store_city?: string | null
  store_pincode?: string | null
  store_region?: string | null
  store_country?: string | null
  gst_no?: string | null
  pan_gst?: string | null
  pan_no?: string | null
}

export type InvoiceSellerOverride = {
  brand: string
  name: string
  address: string
  gst: string
  pan: string | null
  show_contact: false
}

function uniqueIds(values: Array<string | null | undefined>) {
  return Array.from(
    new Set(
      values
        .map((value) => String(value || "").trim())
        .filter(Boolean)
    )
  )
}

export function resolveInvoiceVendorIds(order?: {
  metadata?: Record<string, unknown> | null
  items?: Array<{
    metadata?: Record<string, unknown> | null
    product?: { metadata?: Record<string, unknown> | null } | null
    variant?: {
      product?: { metadata?: Record<string, unknown> | null } | null
    } | null
  }> | null
} | null): string[] {
  const workflows = order?.metadata?.vendor_order_workflows
  if (workflows && typeof workflows === "object" && !Array.isArray(workflows)) {
    const fromWorkflows = uniqueIds(Object.keys(workflows as Record<string, unknown>))
    if (fromWorkflows.length) return fromWorkflows
  }

  return uniqueIds(
    (order?.items || []).map((item) => {
      const meta =
        item?.product?.metadata ||
        item?.variant?.product?.metadata ||
        item?.metadata ||
        {}
      return typeof meta.vendor_id === "string" ? meta.vendor_id : ""
    })
  )
}

export function invoiceSellerFromVendor(vendor: InvoiceVendorLike): InvoiceSellerOverride {
  const address = [
    vendor.store_address,
    [vendor.store_city, vendor.store_pincode].filter(Boolean).join(" - "),
    vendor.store_region,
    vendor.store_country,
  ]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(", ")

  return {
    brand: "OWEG",
    name: String(vendor.store_name || vendor.name || "Vendor"),
    address: address || "Address not provided",
    gst: String(vendor.gst_no || vendor.pan_gst || "Not Provided"),
    pan: vendor.pan_no ? String(vendor.pan_no) : null,
    show_contact: false,
  }
}
