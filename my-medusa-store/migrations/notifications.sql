BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(74638294);

-- One row per notification for one recipient (customer or vendor). Doubles as the in-app inbox.
CREATE TABLE IF NOT EXISTS oweg_notification (
 id uuid PRIMARY KEY,
 recipient_type text NOT NULL CHECK(recipient_type IN ('customer','vendor','admin')),
 recipient_id text NOT NULL,
 category text NOT NULL,
 event_type text NOT NULL,
 title text NOT NULL,
 body text NOT NULL,
 url text,
 image text,
 data jsonb NOT NULL DEFAULT '{}',
 dedupe_key text,
 read_at timestamptz,
 archived_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS oweg_notification_dedupe_idx ON oweg_notification(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS oweg_notification_inbox_idx ON oweg_notification(recipient_type, recipient_id, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS oweg_notification_unread_idx ON oweg_notification(recipient_type, recipient_id) WHERE read_at IS NULL AND archived_at IS NULL;

-- Outbound delivery attempts per channel (push device or email address).
CREATE TABLE IF NOT EXISTS oweg_notification_delivery (
 id uuid PRIMARY KEY,
 notification_id uuid NOT NULL REFERENCES oweg_notification(id) ON DELETE CASCADE,
 channel text NOT NULL CHECK(channel IN ('push','email')),
 subscription_id uuid,
 email text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0,
 next_attempt timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz, lease_token uuid,
 error_code text, accepted_at timestamptz, clicked_at timestamptz,
 click_token uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oweg_notification_delivery_due_idx ON oweg_notification_delivery(next_attempt) WHERE status IN ('pending','sending');
CREATE INDEX IF NOT EXISTS oweg_notification_delivery_notification_idx ON oweg_notification_delivery(notification_id);

-- Per category and channel opt-in/out. Missing row means "use default" (enabled).
CREATE TABLE IF NOT EXISTS oweg_notification_preference (
 recipient_type text NOT NULL,
 recipient_id text NOT NULL,
 category text NOT NULL,
 push boolean NOT NULL DEFAULT true,
 email boolean NOT NULL DEFAULT true,
 in_app boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(recipient_type, recipient_id, category)
);

-- Quiet hours (IST wall clock) and a signed token for one-click email unsubscribe.
CREATE TABLE IF NOT EXISTS oweg_notification_setting (
 recipient_type text NOT NULL,
 recipient_id text NOT NULL,
 quiet_start smallint CHECK(quiet_start BETWEEN 0 AND 23),
 quiet_end smallint CHECK(quiet_end BETWEEN 0 AND 23),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(recipient_type, recipient_id)
);

-- Back-in-stock and price-drop subscriptions (Tier 2).
CREATE TABLE IF NOT EXISTS oweg_product_alert (
 id uuid PRIMARY KEY,
 customer_id text NOT NULL,
 variant_id text NOT NULL,
 product_id text,
 kind text NOT NULL CHECK(kind IN ('back_in_stock','price_drop')),
 target_price numeric,
 baseline_price numeric,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 notified_at timestamptz,
 UNIQUE(customer_id, variant_id, kind)
);
CREATE INDEX IF NOT EXISTS oweg_product_alert_active_idx ON oweg_product_alert(variant_id, kind) WHERE active;
COMMIT;
