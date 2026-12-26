# OWEG monitoring (Prometheus + Loki + Grafana + Alertmanager)

Single-VPS setup for the Hostinger KVM 8 that runs `medusa-api`,
`oweg-payment-worker`, `oweg-notification-worker`, `oweg-commission-settlement`,
Redis, Meilisearch and OpenLiteSpeed (CyberPanel).

```
Browser -> https://grafana.oweg.in -> OpenLiteSpeed (SSL) -> 127.0.0.1:3030 Grafana
                                                              |-> Prometheus 127.0.0.1:9090
                                                              |-> Loki       127.0.0.1:3100
                                                              '-> Alertmanager 127.0.0.1:9093
```

All containers use host networking and bind to `127.0.0.1`; only OpenLiteSpeed
is public.

| Signal | Source | Where you see it |
|---|---|---|
| Response status, latency, TLS expiry of API / storefront / vendor portal / Meilisearch | blackbox-exporter | **Overview** |
| Per-route request rate, 2xx/4xx/5xx, p50/p95/p99, in-flight | `GET /metrics` on Medusa (`src/lib/metrics.ts`) | **API** |
| Outbound calls to Razorpay, shipping, WhatsApp, S3 ... (fetch only) | same | **API** |
| Node runtime: event loop lag, heap, GC, CPU | same | **API** |
| PM2 up / restarts / memory / CPU per process | `scripts/pm2-textfile-exporter.cjs` | **Host & PM2** |
| CPU, RAM, disk, network, load | node-exporter | **Host & PM2** |
| Redis | redis-exporter | **Host & PM2** |
| Application + web-server logs | Alloy -> Loki | **Logs** |

## 1. Prerequisites (already done / do once)

- Docker + Compose on the VPS, `/opt/monitoring` exists, `pm2-logrotate` installed.
- DNS: `A grafana -> 72.61.235.41` at BigRock.
- CyberPanel: **Websites -> Create Website** `grafana.oweg.in`, then **SSL -> Issue SSL**.

## 2. Copy the stack to the VPS

From a checkout on the VPS (after merging this branch):

```bash
cp -r /var/www/oweg/oweg-ecommerce/monitoring/. /opt/monitoring/
cd /opt/monitoring
cp .env.example .env
cp alertmanager/alertmanager.yml.example alertmanager/alertmanager.yml
```

Edit `.env` (`GRAFANA_ADMIN_PASSWORD`) and `alertmanager/alertmanager.yml`
(SMTP + recipient, or enable the Slack block).

## 3. Turn on Medusa metrics

```bash
TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
echo "METRICS_TOKEN=$TOKEN"                                   # add this line to my-medusa-store/.env
printf '%s' "$TOKEN" > /opt/monitoring/prometheus/secrets/metrics_token
chmod 600 /opt/monitoring/prometheus/secrets/metrics_token

cd /var/www/oweg/oweg-ecommerce/my-medusa-store
npm install                      # new dependency: prom-client
npm run build
pm2 restart medusa-api --update-env
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:9000/metrics | head
```

No token configured => `/metrics` returns 404. Wrong token => 401.

## 4. PM2 process metrics

```bash
mkdir -p /opt/monitoring/textfile
node /opt/monitoring/scripts/pm2-textfile-exporter.cjs && cat /opt/monitoring/textfile/pm2.prom
( crontab -l 2>/dev/null; echo '* * * * * PATH=/usr/local/bin:/usr/bin:/bin /usr/bin/node /opt/monitoring/scripts/pm2-textfile-exporter.cjs' ) | crontab -
```

## 5. Start the stack

```bash
cd /opt/monitoring
docker compose -f docker-compose.monitoring.yml up -d
docker compose -f docker-compose.monitoring.yml ps
curl -s http://127.0.0.1:9090/-/ready; curl -s http://127.0.0.1:3100/ready; curl -s http://127.0.0.1:3030/api/health
```

Targets: `curl -s http://127.0.0.1:9090/api/v1/targets | grep -o '"health":"[a-z]*"' | sort | uniq -c`

## 6. Publish Grafana through OpenLiteSpeed

CyberPanel -> **Websites -> List Websites -> grafana.oweg.in -> Manage ->
vHost Conf**, append, save, and restart the web server (`systemctl restart lsws`
or CyberPanel -> Server -> Service Status):

```
extprocessor grafana {
  type                    proxy
  address                 127.0.0.1:3030
  maxConns                100
  pcKeepAliveTimeout      60
  initTimeout             60
  retryTimeout            0
  respBuffer              0
}

context / {
  type                    proxy
  handler                 grafana
  addDefaultCharset       off
}
```

Open `https://grafana.oweg.in`, sign in as `admin` with `GRAFANA_ADMIN_PASSWORD`.
Dashboards appear in the **OWEG** folder; the Overview is the home dashboard.

## 7. Firewall (hPanel -> VPS -> Security -> Firewall) - do this last

- Allow 22, 80, 443 from anywhere.
- Allow 8090 (CyberPanel) and 7080 (OpenLiteSpeed admin) **only from your IP**.
- Block 4720 (Meilisearch) and 9000 (Medusa direct). Everything here uses
  127.0.0.1, so monitoring keeps working.
- Re-check `https://api.oweg.itshover.com/health` afterwards.

## 8. Alerts

Rules are in `prometheus/alerts.yml`: probe down / slow / TLS expiry, API 5xx
ratio and per-route 5xx, p95 latency, event-loop lag, memory, provider failure
rate, PM2 down / restart loops, CPU, RAM, disk, load, Redis, stale exporter.
Reload after editing: `curl -X POST http://127.0.0.1:9090/-/reload`.
Test email delivery:
`docker compose -f docker-compose.monitoring.yml exec alertmanager amtool alert add test severity=critical --alertmanager.url=http://127.0.0.1:9093`
(host-network containers: `amtool` is inside the alertmanager image).

**Add an external uptime check** (UptimeRobot / Better Stack) for
`https://api.oweg.itshover.com/health` and `https://oweg.in`: if the whole VPS
dies, Alertmanager dies with it.

## WhatsApp alerts to the on-call list (optional)

Critical alerts go to email **and** WhatsApp; warnings go to email only.
`whatsapp-alerts/server.cjs` receives Alertmanager's webhook and sends an
Interakt template message to everyone in `whatsapp-alerts/oncall.json`. It runs
separately from Medusa, so alerts still go out when Medusa is down.

1. **Create the template in Interakt** (WhatsApp only allows business-initiated
   messages through an approved template). Category *Utility*, language *English*,
   name `ops_alert_utility`, body with exactly three variables:

   `OWEG monitoring alert: {{1}}. {{2}}. Details: {{3}}. Open Grafana to investigate.`

   Sample values: `FIRING critical` / `storefront is failing its health probe` /
   `storefront at 22 Dec, 14:05 IST`. Wait for approval (Meta may re-categorise it).
2. **Configure the bridge** (on the VPS, in `/opt/monitoring/whatsapp-alerts`):
   ```bash
   cp .env.example .env && cp oncall.example.json oncall.json
   sed -i "s/^WEBHOOK_TOKEN=.*/WEBHOOK_TOKEN=$(openssl rand -hex 24)/" .env
   nano .env          # INTERAKT_API_KEY (same as the store's); keep DRY_RUN=true for now
   nano oncall.json   # your numbers; active=false pauses a person
   ```
3. **Start it and test without sending anything** (`DRY_RUN=true` only logs):
   ```bash
   cd /opt/monitoring
   docker compose -f docker-compose.monitoring.yml --profile whatsapp up -d whatsapp-alerts
   TOKEN=$(grep ^WEBHOOK_TOKEN whatsapp-alerts/.env | cut -d= -f2)
   curl -s -X POST -H "Authorization: Bearer $TOKEN" http://127.0.0.1:9094/test
   docker logs oweg-monitoring-whatsapp-alerts-1 --tail 5
   ```
4. **Connect Alertmanager:** in `alertmanager/alertmanager.yml` uncomment the
   `webhook_configs` block under `team-critical` and paste the same token, then
   `docker compose -f docker-compose.monitoring.yml restart alertmanager`.
5. **Go live** once the template is approved: set `DRY_RUN=false` in
   `whatsapp-alerts/.env`, `docker compose ... --profile whatsapp up -d whatsapp-alerts`,
   and run the `/test` call again. Each message is billed by Interakt/Meta, so
   the bridge caps volume (`MAX_PER_RECIPIENT_PER_HOUR`, `DEDUPE_MINUTES`,
   `SEND_RESOLVED`).

Edits to `oncall.json` apply to the next alert with no restart. `severities`
per person (default `["critical"]`) controls who also gets warnings.

## Optional

- **RDS Postgres**: create a `pg_monitor` user, allow the VPS IP in the RDS
  security group, set `POSTGRES_EXPORTER_DSN` in `.env`, uncomment the
  `postgres` job in `prometheus/prometheus.yml`, then
  `docker compose -f docker-compose.monitoring.yml --profile rds up -d`.
  Import Grafana dashboard ID 9628.
- **Extra community dashboards**: Node Exporter Full (1860), Redis (763).
- **Vercel frontends** (storefront, vendor portal, admin): not scrapable. They
  are covered by the HTTP probes; add Sentry / Vercel Analytics for browser
  errors and Web Vitals.

## Notes / limits

- Outbound metrics only count `fetch()` calls. Anything using axios or
  `node:http` directly (check `package.json` clients) will not appear; logs
  still do. Set `METRICS_TRACK_FETCH=false` to disable the wrapper.
- `/metrics` must stay token-protected: it is reachable through
  `api.oweg.itshover.com` until port 9000 is blocked and OpenLiteSpeed proxies
  only what you intend.
- The access-log status chart assumes OpenLiteSpeed's combined log format
  (`%h %l %u %t "%r" %>s %b ...`); adjust the `pattern` in
  `grafana/dashboards/oweg-logs.json` if yours differs.
- Retention: metrics 15 d / 20 GB, logs 14 d. Change in `.env` and
  `loki/loki-config.yml`.
