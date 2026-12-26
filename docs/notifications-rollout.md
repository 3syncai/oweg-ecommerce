# Unified notifications rollout

New system beside the legacy order-email outbox, Resend module and Interakt WhatsApp outbox (those are untouched).
Customers: in-app inbox + push (+ email for some events). Vendors: in-app inbox + email. Admin: in-app (no UI yet).

## Install (operator action, back up first)
```
cd my-medusa-store
node scripts/install-notifications.cjs --apply
```
Creates `oweg_notification`, `oweg_notification_delivery`, `oweg_notification_preference`, `oweg_notification_setting`, `oweg_product_alert`.

## Environment
- `WEB_PUSH_ENABLED` / `FCM_PUSH_ENABLED` — existing flags, now also gate event push.
- `NOTIFICATION_EMAIL_ENABLED=true` — enables event emails (uses the existing SMTP config and `ORDER_EMAIL_STOREFRONT_URL`).
- `VENDOR_LOW_STOCK_THRESHOLD` (default 5).

## How it runs
- Subscriber `order-notifications` creates customer and vendor notifications for placed, cancelled, shipped, delivered.
- Job `notification-sweeps` (every 5 min) creates return/refund, vendor overdue/payout/low-stock, review-request, abandoned-cart, back-in-stock and price-drop notifications. Every notification has a dedupe key, so reruns are safe.
- Job `dispatch-notifications` (every minute) sends queued push and email.
- Order placed/shipped/delivered/cancelled emails are still sent by the legacy outbox; the new service only adds in-app and push for those, so there are no duplicate emails.

## APIs
Store: `GET/POST /store/notifications`, `GET /store/notifications/unread-count`, `GET/PUT /store/notification-preferences`, `GET/POST/DELETE /store/product-alerts`.
Vendor: `GET/POST /vendor/notifications`, `GET /vendor/notifications/unread-count`, `GET/PUT /vendor/notification-preferences`.

## Admin ops alerts
- Page: Medusa admin > Ops Alerts (`/admin/ops-alerts`), superadmin only and not grantable through custom permissions.
- One shared inbox (recipient `admin:ops`). Created by the `admin_ops` sweep for: dead payment-worker tasks (refund tasks are labelled as refund failures), capture reconciliation errors, failed vendor payouts, and push/email delivery failing (10+ failures in an hour).
- `ADMIN_OPS_ALERT_EMAIL` — optional; also emails each alert (requires `NOTIFICATION_EMAIL_ENABLED=true`).
- `ADMIN_DELIVERY_FAILURE_THRESHOLD` (default 10).

## Safe live rollout (production database)
Everything is OFF until switched on, so deploying the code changes nothing for customers.
1. Back up the database, then run `node scripts/install-notifications.cjs --apply` (additive, `CREATE ... IF NOT EXISTS` only).
2. Deploy the code. With no new env vars, nothing is created or sent.
3. Canary: set `NOTIFICATIONS_ENABLED=true` and `NOTIFICATIONS_CANARY_IDS=<your customer id>,<your vendor id>`. Everyone gets in-app inbox rows, but push and email go only to the listed ids. Place a test order and walk the flows.
4. Sweeps stay off until `NOTIFICATIONS_SWEEP_START=<ISO time>` is set (use the moment you want them to begin). They never look at events older than that time.
5. When happy, remove `NOTIFICATIONS_CANARY_IDS`. Set `NOTIFICATION_EMAIL_ENABLED=true` last.
Rollback: set `NOTIFICATIONS_ENABLED=false` (instant, no deploy of code needed beyond the env change). Tables can stay.

## Push credentials and email links
- Web Push (PWA): `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` (generate with `npx web-push generate-vapid-keys`), `WEB_PUSH_SUBJECT=mailto:...`. Use the same keys on every server or existing subscriptions stop delivering.
- Native apps (FCM; iOS is delivered via APNs through Firebase): `FCM_PROJECT_ID` plus `FCM_SERVICE_ACCOUNT_FILE` (path to the service-account JSON, kept outside the repo) or `FCM_SERVICE_ACCOUNT_JSON`. The key must come from the same Firebase project as the app's `google-services.json` / `GoogleService-Info.plist`.
- `ORDER_EMAIL_STOREFRONT_URL` must be an `https://` origin (no path). Notification emails fail with `invalid_storefront_origin` otherwise, and the delivery row only shows a generic `TRANSPORT_ERROR`.
