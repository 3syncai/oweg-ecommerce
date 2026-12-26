'use client'

import { useEffect, useState } from 'react'

type Category = { key: string; label: string; description: string; transactional: boolean; push: boolean; email: boolean; in_app: boolean }
type Prefs = { categories: Category[]; quiet_hours: { start: number; end: number; custom: boolean } }
type Channel = 'push' | 'email'

const hourLabel = (hour: number) => `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`

export default function NotificationCategoryPreferences() {
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/medusa/notification-preferences', { cache: 'no-store', signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error(); return response.json() })
      .then(setPrefs)
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load notification preferences.') })
    return () => controller.abort()
  }, [])

  async function save(body: Record<string, unknown>, key: string, optimistic: (current: Prefs) => Prefs) {
    if (!prefs) return
    const previous = prefs
    setPrefs(optimistic(prefs)); setSaving(key); setError('')
    try {
      const response = await fetch('/api/medusa/notification-preferences', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error()
      setPrefs(await response.json())
    } catch { setPrefs(previous); setError('Could not save your change. Please try again.') } finally { setSaving('') }
  }

  const toggle = (category: Category, channel: Channel) =>
    save({ category: category.key, [channel]: !category[channel] }, `${category.key}:${channel}`, current => ({
      ...current, categories: current.categories.map(entry => (entry.key === category.key ? { ...entry, [channel]: !entry[channel] } : entry)),
    }))

  if (error && !prefs) return <p role="alert" className="text-sm text-red-700">{error}</p>
  if (!prefs) return <p role="status" className="text-sm text-gray-600">Loading preferences…</p>

  const quiet = prefs.quiet_hours
  return (
    <section aria-labelledby="notification-prefs-heading" className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-6">
      <h2 id="notification-prefs-heading" className="text-lg font-semibold text-gray-900">What you want to hear about</h2>
      <p className="mt-1 text-sm text-gray-600">Choose how we reach you for each type of update. Order and account updates always appear in your inbox.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}

      <div className="mt-4 divide-y divide-gray-100">
        {prefs.categories.map(category => (
          <div key={category.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-gray-900">{category.label}</p>
              <p className="text-sm text-gray-600">{category.description}</p>
            </div>
            <div className="flex items-center gap-4">
              {(['push', 'email'] as const).map(channel => (
                <label key={channel} className="flex min-h-[44px] items-center gap-2 text-sm text-gray-800">
                  <input type="checkbox" className="h-5 w-5 accent-[#155344]" checked={category[channel]} disabled={saving === `${category.key}:${channel}`} onChange={() => toggle(category, channel)} />
                  {channel === 'push' ? 'Push' : 'Email'}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 rounded-xl bg-[#edf4e9] p-4">
        <p className="font-medium text-gray-900">Quiet hours</p>
        <p className="text-sm text-gray-600">Deals and reminders wait until the window ends (India time). Order updates are never delayed.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          {(['start', 'end'] as const).map(side => (
            <label key={side} className="flex items-center gap-2">
              {side === 'start' ? 'From' : 'Until'}
              <select className="min-h-[44px] rounded-lg border border-gray-300 bg-white px-2" value={quiet[side]} disabled={saving === 'quiet'}
                onChange={event => {
                  const value = Number(event.target.value)
                  const next = { start: quiet.start, end: quiet.end, [side]: value }
                  void save({ quiet_hours: next }, 'quiet', current => ({ ...current, quiet_hours: { ...next, custom: true } }))
                }}>
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
    </section>
  )
}
