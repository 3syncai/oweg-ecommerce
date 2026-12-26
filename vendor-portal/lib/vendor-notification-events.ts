export const VENDOR_NOTIFICATIONS_CHANGED = "oweg:vendor-notifications-changed"

/** Tell the bell and inbox page to refetch after marking read or dismissing. */
export function announceVendorNotificationsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VENDOR_NOTIFICATIONS_CHANGED))
}
