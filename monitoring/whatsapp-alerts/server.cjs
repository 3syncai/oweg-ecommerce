'use strict'
/*
 * Alertmanager -> WhatsApp (Interakt) bridge. Zero dependencies.
 *
 * Runs on the monitoring host, independent of Medusa, so alerts still go out
 * when Medusa itself is down. Alertmanager POSTs its webhook payload to
 * POST /alert; the on-call list is re-read from oncall.json on every alert, so
 * adding or removing people needs no restart.
 *
 * WhatsApp only allows business-initiated messages through an approved
 * template. Create a template named ALERT_TEMPLATE (default ops_alert_utility,
 * English, 3 body variables) in Interakt; see monitoring/README.md.
 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const OFFICIAL_URL = 'https://api.interakt.ai/v1/public/message/'
const C = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 9094),
  token: (process.env.WEBHOOK_TOKEN || '').trim(),
  apiKey: (process.env.INTERAKT_API_KEY || '').trim(),
  apiUrl: process.env.INTERAKT_TEST_URL || OFFICIAL_URL, // INTERAKT_TEST_URL is for local tests only
  template: process.env.ALERT_TEMPLATE || 'ops_alert_utility',
  oncallFile: process.env.ONCALL_FILE || path.join(__dirname, 'oncall.json'),
  dryRun: process.env.DRY_RUN === 'true',
  maxPerHour: Number(process.env.MAX_PER_RECIPIENT_PER_HOUR || 12),
  dedupeMs: Number(process.env.DEDUPE_MINUTES || 10) * 60_000,
  sendResolved: process.env.SEND_RESOLVED !== 'false',
  timeoutMs: 15_000,
}

const log = (event, extra = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...extra }))

if (!C.token) { console.error('WEBHOOK_TOKEN is required'); process.exit(1) }
if (!C.dryRun && !C.apiKey) { console.error('INTERAKT_API_KEY is required (or set DRY_RUN=true)'); process.exit(1) }

/** Indian mobile numbers only, like the store's own Interakt integration. */
function normalizePhone(value) {
  const d = String(value || '').replace(/\D/g, '')
  if (d.length === 10) return d
  if (d.length === 11 && d.startsWith('0')) return d.slice(1)
  if (d.length === 12 && d.startsWith('91')) return d.slice(2)
  return null
}
const mask = (p) => `+91******${p.slice(-4)}`

function loadOncall() {
  const data = JSON.parse(fs.readFileSync(C.oncallFile, 'utf8'))
  const list = Array.isArray(data) ? data : data.oncall
  if (!Array.isArray(list)) throw new Error('oncall.json must contain an "oncall" array')
  const out = []
  for (const p of list) {
    if (p.active === false) continue
    const phone = normalizePhone(p.phone)
    if (!phone) { log('oncall_invalid_phone', { name: p.name }); continue }
    out.push({ name: String(p.name || 'unnamed'), phone, severities: Array.isArray(p.severities) && p.severities.length ? p.severities : ['critical'] })
  }
  return out
}

// WhatsApp template variables cannot contain newlines/tabs or long space runs.
const clean = (s, max = 150) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max) || '-'

const ist = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

const RANK = { critical: 3, warning: 2, info: 1 }
function severityOf(payload) {
  const labels = payload.commonLabels || {}
  if (labels.severity) return String(labels.severity)
  return (payload.alerts || []).map((a) => a.labels?.severity).filter(Boolean).sort((a, b) => (RANK[b] || 0) - (RANK[a] || 0))[0] || 'critical'
}

/** Builds the 3 template body values from an Alertmanager v4 payload. */
function buildMessage(payload) {
  const alerts = payload.alerts || []
  const status = payload.status === 'resolved' ? 'RESOLVED' : 'FIRING'
  const severity = severityOf(payload)
  const shown = alerts.filter((a) => (status === 'RESOLVED' ? a.status === 'resolved' : a.status === 'firing'))
  const list = shown.length ? shown : alerts
  const first = list[0] || {}
  const summary = first.annotations?.summary || first.labels?.alertname || payload.commonLabels?.alertname || 'Alert'
  const more = list.length > 1 ? ` (+${list.length - 1} more)` : ''
  const where = payload.commonLabels?.service || first.labels?.service || first.labels?.job || first.labels?.instance || 'oweg-vps'
  return {
    severity, status,
    bodyValues: [clean(`${status} ${severity}`, 40), clean(summary + more, 160), clean(`${where} at ${ist.format(new Date())} IST`, 80)],
  }
}

const recent = new Map() // phone -> [timestamps] (rate limit)
const seen = new Map()   // dedupe key -> timestamp

function allowed(phone, key) {
  const now = Date.now()
  for (const [k, t] of seen) if (now - t > C.dedupeMs) seen.delete(k)
  if (seen.has(key)) return 'duplicate'
  const hits = (recent.get(phone) || []).filter((t) => now - t < 3_600_000)
  if (hits.length >= C.maxPerHour) { recent.set(phone, hits); return 'rate_limited' }
  hits.push(now); recent.set(phone, hits); seen.set(key, now)
  return null
}

async function sendOne(person, bodyValues, callbackData) {
  if (C.dryRun) { log('dry_run', { to: mask(person.phone), bodyValues }); return 'dry-run' }
  const res = await fetch(C.apiUrl, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(C.timeoutMs),
    headers: { Authorization: `Basic ${C.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ countryCode: '+91', phoneNumber: person.phone, type: 'Template', callbackData,
      template: { name: C.template, languageCode: 'en', bodyValues } }),
  })
  if (!res.ok) throw new Error(`interakt_http_${res.status}`)
  const body = await res.json().catch(() => null)
  if (!body || body.result === false || !body.id) throw new Error('interakt_unexpected_response')
  return body.id
}

async function handleAlert(payload) {
  if (payload.status === 'resolved' && !C.sendResolved) return { sent: 0, skipped: 'resolved_disabled' }
  const msg = buildMessage(payload)
  const people = loadOncall().filter((p) => p.severities.includes(msg.severity))
  if (!people.length) { log('no_recipients', { severity: msg.severity }); return { sent: 0, skipped: 'no_recipients' } }

  let sent = 0, failed = 0
  const skipped = []
  for (const person of people) {
    const key = crypto.createHash('sha256').update(`${person.phone}|${msg.status}|${msg.bodyValues[1]}`).digest('hex')
    const why = allowed(person.phone, key)
    if (why) { skipped.push(why); log('skipped', { to: mask(person.phone), reason: why }); continue }
    try {
      const id = await sendOne(person, msg.bodyValues, `alert-${key.slice(0, 16)}`)
      sent++; log('sent', { to: mask(person.phone), id, status: msg.status, severity: msg.severity })
    } catch (err) {
      failed++; seen.delete(key) // allow Alertmanager's retry to try again
      log('send_failed', { to: mask(person.phone), error: err.message })
    }
  }
  return { sent, failed, skipped }
}

const server = http.createServer((req, res) => {
  const reply = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
  const auth = String(req.headers.authorization || '')
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  const authorized = supplied.length === C.token.length && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(C.token))

  if (req.method === 'GET' && req.url === '/healthz') return reply(200, { ok: true, dryRun: C.dryRun })
  if (!authorized) return reply(401, { error: 'unauthorized' })
  if (req.method !== 'POST' || (req.url !== '/alert' && req.url !== '/test')) return reply(404, { error: 'not_found' })

  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 1_000_000) req.destroy() })
  req.on('end', async () => {
    try {
      const payload = req.url === '/test'
        ? { status: 'firing', commonLabels: { severity: 'critical', service: 'test' }, alerts: [{ status: 'firing', labels: { alertname: 'TestAlert', severity: 'critical' }, annotations: { summary: 'Test alert from OWEG monitoring' } }] }
        : JSON.parse(raw || '{}')
      const result = await handleAlert(payload)
      // 5xx makes Alertmanager retry; only do that when sends failed and none succeeded.
      reply(result.failed && !result.sent ? 502 : 200, result)
    } catch (err) {
      log('handler_error', { error: err.message })
      reply(500, { error: 'handler_error' })
    }
  })
})

server.listen(C.port, C.host, () => log('listening', { host: C.host, port: C.port, dryRun: C.dryRun, template: C.template }))
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)))

module.exports = { buildMessage, normalizePhone, clean }
