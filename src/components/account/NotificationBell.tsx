'use client'

import Link from 'next/link'
import { Bell } from 'lucide-react'
import { useUnreadNotifications } from '@/hooks/useUnreadNotifications'

export default function NotificationBell({ className = '', iconClassName = 'w-6 h-6' }: { className?: string; iconClassName?: string }) {
  const unread = useUnreadNotifications()
  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'
  return (
    <Link href="/notifications" className={`relative ${className}`} aria-label={label}>
      <Bell className={iconClassName} aria-hidden="true" />
      {unread > 0 && (
        <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-[18px] text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  )
}
