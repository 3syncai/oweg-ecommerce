import { apiRequest } from "./client"

export type VendorInboxItem = {
  id: string
  category: string
  event_type: string
  title: string
  body: string
  url: string | null
  read_at: string | null
  created_at: string
}

export type VendorNotificationCategory = {
  key: string
  label: string
  description: string
  transactional: boolean
  push: boolean
  email: boolean
  in_app: boolean
}

export type VendorNotificationPreferences = { categories: VendorNotificationCategory[] }

export const vendorNotificationsApi = {
  list: (params: { offset?: number; limit?: number; unread?: boolean } = {}) =>
    apiRequest<{ notifications: VendorInboxItem[]; has_more: boolean; unread_count: number }>("/vendor/notifications", {
      params: { offset: params.offset, limit: params.limit, unread: params.unread ? "true" : undefined },
    }),
  unreadCount: () => apiRequest<{ unread_count: number }>("/vendor/notifications/unread-count"),
  markRead: (ids: string[] | "all") =>
    apiRequest<{ unread_count: number }>("/vendor/notifications", { method: "POST", data: { action: "read", ids } }),
  archive: (ids: string[] | "all") =>
    apiRequest<{ unread_count: number }>("/vendor/notifications", { method: "POST", data: { action: "archive", ids } }),
  getPreferences: () => apiRequest<VendorNotificationPreferences>("/vendor/notification-preferences"),
  setPreference: (category: string, values: { email?: boolean; in_app?: boolean }) =>
    apiRequest<VendorNotificationPreferences>("/vendor/notification-preferences", { method: "PUT", data: { category, ...values } }),
}
