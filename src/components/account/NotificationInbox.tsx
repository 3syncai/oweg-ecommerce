'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { Bell, CheckCheck, Settings, ArrowRight, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthProvider'
import { announceNotificationsChanged } from '@/hooks/useUnreadNotifications'
import styles from './NotificationInbox.module.css'

type Item = { id: string; category: string; title: string; body: string; url: string | null; read_at: string | null; created_at: string }
type Campaign = { id: string; title: string; body: string; url: string; image: string | null; sent_at: string | null; expired: boolean }

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'orders', label: 'Orders' },
  { key: 'returns', label: 'Returns' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'reminders', label: 'Reminders' },
  { key: 'offers', label: 'Offers' },
] as const
type TabKey = (typeof TABS)[number]['key']
const LABEL: Record<string, string> = { orders: 'Orders', returns: 'Returns', account: 'Account', alerts: 'Alerts', reminders: 'Reminders', offers: 'Offers' }
const PAGE = 20

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export default function NotificationInbox() {
  const { customer, initializing } = useAuth()
  const customerId = customer?.id
  const [tab, setTab] = useState<TabKey>('all')
  const [items, setItems] = useState<Item[]>([])
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [unread, setUnread] = useState(0)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  // Reload from the start whenever the account, tab or retry changes.
  useEffect(() => {
    if (initializing || !customerId) return
    const controller = new AbortController()
    setLoading(true); setError(''); setItems([]); setCampaigns([])
    const personal = fetch(`/api/medusa/notifications?limit=${PAGE}${tab === 'all' ? '' : `&category=${tab}`}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error('Unable to load notifications. Please try again.'); return response.json() })
    // Broadcast campaigns predate per-user notifications; show them under All and Offers.
    const broadcasts = tab === 'all' || tab === 'offers'
      ? fetch('/api/medusa/push-inbox?offset=0', { cache: 'no-store', signal: controller.signal }).then(r => (r.ok ? r.json() : { notifications: [] })).catch(() => ({ notifications: [] }))
      : Promise.resolve({ notifications: [] })
    Promise.all([personal, broadcasts])
      .then(([data, campaignData]) => {
        if (controller.signal.aborted) return
        setItems(data.notifications); setMore(data.has_more); setUnread(data.unread_count ?? 0)
        setCampaigns(campaignData.notifications ?? [])
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [customerId, initializing, tab, retry])

  const loadMore = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch(`/api/medusa/notifications?limit=${PAGE}&offset=${items.length}${tab === 'all' ? '' : `&category=${tab}`}`, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data = await response.json()
      setItems(previous => [...previous, ...data.notifications]); setMore(data.has_more)
    } catch { setError('Unable to load more notifications. Please try again.') } finally { setLoading(false) }
  }, [items.length, tab])

  const act = async (action: 'read' | 'archive', ids: string[] | 'all') => {
    const response = await fetch('/api/medusa/notifications', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ids }),
    }).catch(() => null)
    if (!response?.ok) return
    const data = await response.json()
    setUnread(data.unread_count ?? 0)
    announceNotificationsChanged()
  }
  const markAllRead = async () => {
    setItems(previous => previous.map(item => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })))
    await act('read', 'all')
  }
  const open = (item: Item) => {
    if (item.read_at) return
    setItems(previous => previous.map(entry => (entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry)))
    void act('read', [item.id])
  }
  const dismiss = (item: Item) => {
    setItems(previous => previous.filter(entry => entry.id !== item.id))
    void act('archive', [item.id])
  }

  const empty = !loading && !error && items.length === 0 && campaigns.length === 0
  return (
    <section className={styles.inbox} aria-labelledby="notification-heading">
      <header className={styles.header}>
        <div>
          <h1 id="notification-heading">Notifications{unread > 0 ? ` (${unread})` : ''}</h1>
          <p>Order updates, alerts and offers from OWEG.</p>
        </div>
        <div className={styles.actions}>
          {unread > 0 && (
            <button type="button" className={styles.settings} onClick={markAllRead}>
              <CheckCheck size={18} aria-hidden="true" /> Mark all read
            </button>
          )}
          <Link href="/account/notifications" className={styles.settings}>
            <Settings size={18} aria-hidden="true" /> Settings
          </Link>
        </div>
      </header>

      {initializing ? <p role="status" className={styles.empty}>Loading your account…</p> : !customer ? (
        <div className={styles.empty}>
          <span className={styles.badge}><Bell size={25} aria-hidden="true" /></span>
          <h2>Sign in to view your updates</h2>
          <p>See the notifications sent to your OWEG account.</p>
          <Link href="/login?redirect=%2Fnotifications">Sign in</Link>
        </div>
      ) : (
        <>
          <div className={styles.tabs} role="tablist" aria-label="Notification categories">
            {TABS.map(entry => (
              <button key={entry.key} type="button" role="tab" aria-selected={tab === entry.key} className={tab === entry.key ? styles.tabActive : styles.tab} onClick={() => setTab(entry.key)}>
                {entry.label}
              </button>
            ))}
          </div>

          {error && (
            <div className={styles.empty}>
              <p role="alert">{error}</p>
              <button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button>
            </div>
          )}

          {!error && (
            <div className={styles.list} aria-busy={loading}>
              {items.map(item => {
                const body = (
                  <>
                    <div className={styles.meta}>
                      <span><Bell size={14} aria-hidden="true" /> {LABEL[item.category] ?? 'OWEG'}</span>
                      <time dateTime={item.created_at}>{when(item.created_at)}</time>
                    </div>
                    <h2>{item.title}</h2>
                    <p>{item.body}</p>
                  </>
                )
                return (
                  <article key={item.id} className={item.read_at ? styles.message : styles.messageUnread}>
                    {item.url ? (
                      <Link href={item.url} prefetch={false} onClick={() => open(item)} className={styles.messageLink}>
                        {body}
                        <span className={styles.open}>View <ArrowRight size={16} aria-hidden="true" /></span>
                      </Link>
                    ) : <div onClick={() => open(item)}>{body}</div>}
                    <button type="button" className={styles.dismiss} aria-label={`Dismiss ${item.title}`} onClick={() => dismiss(item)}><X size={16} aria-hidden="true" /></button>
                  </article>
                )
              })}
              {campaigns.map(message => (
                <article key={`c-${message.id}`} className={styles.message}>
                  <div className={styles.meta}>
                    <span><Bell size={14} aria-hidden="true" /> OWEG</span>
                    {message.sent_at && <time dateTime={message.sent_at}>{when(message.sent_at)}</time>}
                  </div>
                  <h2>{message.title}</h2>
                  <p>{message.body}</p>
                  {message.image && <Image className={styles.image} src={message.image} alt="" width={640} height={320} unoptimized />}
                  {message.expired ? <span className={styles.expired}>Offer ended</span> : (
                    <Link className={styles.open} href={message.url} prefetch={false}>View update <ArrowRight size={16} aria-hidden="true" /></Link>
                  )}
                </article>
              ))}
              {loading && [0, 1, 2].map(id => <div key={id} className={styles.skeleton} aria-hidden="true" />)}
            </div>
          )}

          {empty && (
            <div className={styles.empty}>
              <span className={styles.badge}><Bell size={25} aria-hidden="true" /></span>
              <h2>You’re all caught up</h2>
              <p>New notifications will appear here when there is something for you.</p>
            </div>
          )}

          {more && !loading && !error && (
            <nav className={styles.pagination} aria-label="Notification pages">
              <button type="button" onClick={loadMore}>Load more</button>
            </nav>
          )}
        </>
      )}
    </section>
  )
}
