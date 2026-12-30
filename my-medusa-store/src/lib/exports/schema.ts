import type { PoolClient } from "pg"

// Run only through the install command. A change is recorded once per SQL statement,
// without taking a shared row lock on the checkout/inventory write path.
export async function installExportSchema(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS oweg_export_jobs (
      id uuid PRIMARY KEY,
      kind text NOT NULL,
      scope_key text NOT NULL,
      filters jsonb NOT NULL,
      state text NOT NULL CHECK (state IN ('queued','running','ready','failed')),
      attempts integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz,
      completed_at timestamptz,
      snapshot_at timestamptz,
      snapshot_id text,
      object_key text,
      row_count integer,
      missing_images integer,
      error_message text
    );
    CREATE UNIQUE INDEX IF NOT EXISTS oweg_export_job_inflight
      ON oweg_export_jobs(kind, scope_key) WHERE state IN ('queued','running');
    CREATE INDEX IF NOT EXISTS oweg_export_job_lookup
      ON oweg_export_jobs(kind, scope_key, completed_at DESC);
    CREATE TABLE IF NOT EXISTS oweg_export_requests (
      job_id uuid REFERENCES oweg_export_jobs(id) ON DELETE CASCADE,
      actor_id text NOT NULL,
      requested_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (job_id, actor_id)
    );
    CREATE INDEX IF NOT EXISTS oweg_export_requests_actor
      ON oweg_export_requests(actor_id, requested_at DESC);
    CREATE TABLE IF NOT EXISTS oweg_export_workers (
      kind text PRIMARY KEY,
      last_seen timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oweg_catalog_changes (
      changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      writer bigint NOT NULL DEFAULT txid_current()
    );
    CREATE INDEX IF NOT EXISTS oweg_catalog_change_time ON oweg_catalog_changes(changed_at);
    CREATE OR REPLACE FUNCTION oweg_mark_catalog_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO oweg_catalog_changes DEFAULT VALUES;
      RETURN NULL;
    END $$;
  `)
  const tables = ["product", "product_variant", "product_collection", "image", "vendor",
    "product_variant_price_set", "price", "price_list", "inventory_level", "stock_location",
    "product_variant_inventory_item", "product_category_product", "product_sales_channel", "product_tags"]
  for (const table of tables) {
    await client.query(`DROP TRIGGER IF EXISTS oweg_catalog_changed ON ${table};
      CREATE TRIGGER oweg_catalog_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION oweg_mark_catalog_changed()`)
  }
}
