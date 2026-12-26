#!/usr/bin/env node
/*
 * Writes PM2 process metrics in Prometheus text format for node-exporter's
 * textfile collector. Run every minute from cron (see README.md):
 *
 *   * * * * * PATH=/usr/local/bin:/usr/bin:/bin /usr/bin/node /opt/monitoring/scripts/pm2-textfile-exporter.cjs
 *
 * Env: TEXTFILE_DIR (default /opt/monitoring/textfile), PM2_BIN (default pm2)
 */
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const dir = process.env.TEXTFILE_DIR || '/opt/monitoring/textfile'
const pm2 = process.env.PM2_BIN || 'pm2'
const out = path.join(dir, 'pm2.prom')

const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')

function main() {
  // `pm2 jlist` can print banner lines before the JSON array; skip to the first '['.
  const raw = execFileSync(pm2, ['jlist'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 20000 })
  const list = JSON.parse(raw.slice(raw.indexOf('[')))
  const now = Date.now()
  const lines = []
  const metric = (name, help, type) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`)
  }

  metric('pm2_process_up', '1 if the PM2 process status is online', 'gauge')
  for (const p of list) lines.push(`pm2_process_up{app="${esc(p.name)}"} ${p.pm2_env?.status === 'online' ? 1 : 0}`)

  metric('pm2_process_restarts_total', 'Restart count reported by PM2', 'counter')
  for (const p of list) lines.push(`pm2_process_restarts_total{app="${esc(p.name)}"} ${p.pm2_env?.restart_time ?? 0}`)

  metric('pm2_process_unstable_restarts', 'Unstable restarts reported by PM2', 'gauge')
  for (const p of list) lines.push(`pm2_process_unstable_restarts{app="${esc(p.name)}"} ${p.pm2_env?.unstable_restarts ?? 0}`)

  metric('pm2_process_memory_bytes', 'Process memory (RSS) in bytes', 'gauge')
  for (const p of list) lines.push(`pm2_process_memory_bytes{app="${esc(p.name)}"} ${p.monit?.memory ?? 0}`)

  metric('pm2_process_cpu_percent', 'Process CPU usage percent', 'gauge')
  for (const p of list) lines.push(`pm2_process_cpu_percent{app="${esc(p.name)}"} ${p.monit?.cpu ?? 0}`)

  metric('pm2_process_uptime_seconds', 'Seconds since the process was (re)started', 'gauge')
  for (const p of list) {
    const up = p.pm2_env?.status === 'online' && p.pm2_env?.pm_uptime ? Math.max(0, (now - p.pm2_env.pm_uptime) / 1000) : 0
    lines.push(`pm2_process_uptime_seconds{app="${esc(p.name)}"} ${up.toFixed(0)}`)
  }

  metric('pm2_exporter_last_success_timestamp_seconds', 'Unix time of the last successful export', 'gauge')
  lines.push(`pm2_exporter_last_success_timestamp_seconds ${Math.floor(now / 1000)}`)

  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${out}.${process.pid}.tmp`
  fs.writeFileSync(tmp, lines.join('\n') + '\n')
  fs.renameSync(tmp, out) // atomic so node-exporter never reads a partial file
}

try {
  main()
} catch (err) {
  console.error('[pm2-textfile-exporter]', err && err.message ? err.message : err)
  process.exit(1)
}
