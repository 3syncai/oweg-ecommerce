export type RecipientType = "customer" | "vendor" | "admin"
export type Channel = "in_app" | "push" | "email"

export type CategoryDef = {
  label: string
  description: string
  recipient: RecipientType
  /** Transactional categories ignore quiet hours and frequency caps; in-app is always on. */
  transactional: boolean
}

export const CATEGORIES = {
  orders: { label: "Orders & delivery", description: "Order confirmation, shipping, delivery and cancellation updates", recipient: "customer", transactional: true },
  returns: { label: "Returns & refunds", description: "Return requests, pickups and refund status", recipient: "customer", transactional: true },
  account: { label: "Account & security", description: "Sign-in alerts and password changes", recipient: "customer", transactional: true },
  alerts: { label: "Price & stock alerts", description: "Price drops and back-in-stock on items you follow", recipient: "customer", transactional: false },
  reminders: { label: "Reminders", description: "Cart, wishlist and review reminders", recipient: "customer", transactional: false },
  offers: { label: "Deals & offers", description: "Sales, coupons and recommendations", recipient: "customer", transactional: false },
  vendor_orders: { label: "Orders", description: "New orders, acceptance deadlines and cancellations", recipient: "vendor", transactional: true },
  vendor_returns: { label: "Returns & replacements", description: "Return and replacement requests on your orders", recipient: "vendor", transactional: true },
  vendor_inventory: { label: "Inventory", description: "Low stock and out-of-stock alerts", recipient: "vendor", transactional: false },
  vendor_finance: { label: "Payouts & invoices", description: "Payouts, commission invoices and settlements", recipient: "vendor", transactional: true },
  vendor_catalog: { label: "Catalog", description: "Product approvals, rejections and brand authorizations", recipient: "vendor", transactional: true },
  admin_ops: { label: "Operations", description: "Failures, refunds and payment issues", recipient: "admin", transactional: true },
} as const satisfies Record<string, CategoryDef>

export type Category = keyof typeof CATEGORIES

export type EventDef = {
  category: Category
  /** Channels this event uses by default; user preferences can only narrow this. */
  channels: Channel[]
}

export const EVENTS = {
  // Customer: orders (email for these still comes from the legacy order-email outbox)
  order_placed: { category: "orders", channels: ["in_app", "push"] },
  order_shipped: { category: "orders", channels: ["in_app", "push"] },
  order_out_for_delivery: { category: "orders", channels: ["in_app", "push"] },
  order_delivered: { category: "orders", channels: ["in_app", "push"] },
  order_cancelled: { category: "orders", channels: ["in_app", "push"] },
  payment_failed: { category: "orders", channels: ["in_app", "push", "email"] },
  delivery_attempt_failed: { category: "orders", channels: ["in_app", "push"] },
  // Customer: returns
  return_requested: { category: "returns", channels: ["in_app", "push", "email"] },
  return_approved: { category: "returns", channels: ["in_app", "push", "email"] },
  return_rejected: { category: "returns", channels: ["in_app", "push", "email"] },
  return_picked_up: { category: "returns", channels: ["in_app", "push"] },
  refund_processed: { category: "returns", channels: ["in_app", "push", "email"] },
  // Customer: account
  password_changed: { category: "account", channels: ["in_app", "push", "email"] },
  new_login: { category: "account", channels: ["in_app", "email"] },
  // Customer: engagement
  back_in_stock: { category: "alerts", channels: ["in_app", "push", "email"] },
  price_drop: { category: "alerts", channels: ["in_app", "push", "email"] },
  cart_abandoned: { category: "reminders", channels: ["in_app", "push", "email"] },
  wishlist_reminder: { category: "reminders", channels: ["in_app", "push"] },
  review_request: { category: "reminders", channels: ["in_app", "push", "email"] },
  deal_alert: { category: "offers", channels: ["in_app", "push"] },
  // Vendor
  // Vendor new-order email is sent by the dedicated SMTP mailer so it is not gated on the notification rollout.
  vendor_new_order: { category: "vendor_orders", channels: ["in_app"] },
  vendor_acceptance_overdue: { category: "vendor_orders", channels: ["in_app", "email"] },
  vendor_order_cancelled: { category: "vendor_orders", channels: ["in_app", "email"] },
  vendor_return_requested: { category: "vendor_returns", channels: ["in_app", "email"] },
  vendor_replacement_requested: { category: "vendor_returns", channels: ["in_app", "email"] },
  vendor_low_stock: { category: "vendor_inventory", channels: ["in_app", "email"] },
  vendor_out_of_stock: { category: "vendor_inventory", channels: ["in_app", "email"] },
  vendor_payout_processed: { category: "vendor_finance", channels: ["in_app", "email"] },
  vendor_invoice_generated: { category: "vendor_finance", channels: ["in_app", "email"] },
  vendor_product_approved: { category: "vendor_catalog", channels: ["in_app", "email"] },
  vendor_product_rejected: { category: "vendor_catalog", channels: ["in_app", "email"] },
  // Admin
  admin_payment_failure: { category: "admin_ops", channels: ["in_app", "email"] },
  admin_refund_failed: { category: "admin_ops", channels: ["in_app", "email"] },
  admin_payout_failed: { category: "admin_ops", channels: ["in_app", "email"] },
  admin_delivery_failing: { category: "admin_ops", channels: ["in_app", "email"] },
} as const satisfies Record<string, EventDef>

export type EventType = keyof typeof EVENTS

export const MAX_PUSH_PER_DAY_NON_TRANSACTIONAL = 4
export const DEFAULT_QUIET_START_IST = 22
export const DEFAULT_QUIET_END_IST = 8
