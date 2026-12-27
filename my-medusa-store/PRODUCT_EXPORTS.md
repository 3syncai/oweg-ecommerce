# OWEG product catalogue export

The Products toolbar's **Export** action generates an Excel workbook. **CSV** keeps the Medusa export drawer. A separate worker builds files. The dashboard and API never assemble a workbook during an HTTP request.

## What admins see

1. Open Products. The export covers all matching published, approved, non-gift-card listings. Search, status, category, collection, type, tag, sales channel and creation/update dates are supported. Page size, pagination and sorting have no effect on the export. A draft-only selection produces an empty workbook.
2. Click Export. A fresh matching report downloads immediately. For a new job the button shows Preparing Excel… and downloads automatically when ready. Closing the page does not cancel the job. Reopen Products and use Download last Excel to get the latest request from that account. A historical download represents the original snapshot. Click Export for a fresh check.
3. The workbook contains one sheet named Product prices. Row 6 contains the filterable headings. Rows 1–6 stay frozen.

| Column | Content |
| --- | --- |
| B | Brand name, from metadata, collection or title |
| C | Embedded 128px JPEG thumbnail displayed at 94px |
| D | Clickable product image URL |
| E | Product name |
| F | Clickable storefront link with the selected offer for multi-variant products |
| G | Public SKU written as text, including leading zeroes. Missing SKUs are marked Missing. |
| H | MRP in INR |
| I | Website selling price in INR. Amber indicates a listed price with no available stock. |

The export groups listings by catalogue identity and normalized public SKU, using the existing public SKU mapping. It chooses an in-stock offer before an out-of-stock one, then the lowest price, then the most free stock and a stable variant ID. Stock is available quantity after reservations at Default Warehouse. Unmanaged inventory is available. A backorder flag alone does not count as stock. The chosen seller supplies the title, URL, variant image and price. Missing prices stay blank. The report uses untiered INR catalogue prices and active price lists, including the OWEG special price list. It excludes checkout coupons, account-specific prices, shipping and temporary flash-sale promotions.

## Setup

All commands run in `my-medusa-store`. Use the same revision for the backend, worker and dashboard. Node 22 is recommended. The existing postinstall and prebuild scripts patch the Medusa 2.11.3 dashboard.

| Setting | Purpose |
| --- | --- |
| DATABASE_URL | Same PostgreSQL database as Medusa. Use the existing verified TLS configuration. |
| OWEG_EXPORT_BUCKET | Private reports bucket by default. To use the catalogue bucket, set this to the exact value of S3_BUCKET and explicitly enable public links. |
| OWEG_EXPORT_PUBLIC_LINKS | Set to true on the API and worker only for a public product catalogue. Anyone with the direct S3 URL can download the file without signing in. |
| S3_REGION or AWS_REGION | Export bucket region |
| S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY | Existing AWS credentials if set, otherwise use the SDK credential provider chain |
| S3_BUCKET or AWS_S3_BUCKET | Catalogue bucket used to validate image hosts |
| OWEG_EXPORT_IMAGE_HOSTS | Optional comma-separated exact HTTPS image hostnames. Only add trusted public image origins. |
| OWEG_EXPORT_SITE_URL | Storefront origin. Defaults to https://oweg.in to match the client workbook. |
| OWEG_SPECIAL_PRICE_LIST_ID | Existing special price list ID. Default pl_1765232034558. |
| OWEG_EXPORT_CACHE_DIR | Optional writable private folder for the worker thumbnail cache |
| OWEG_EXPORT_THUMBNAIL_SEED_DIR | Optional private directory of verified thumbnails for immutable cdn.storehippo.com URLs. Each file is a 128px JPEG named after the SHA-256 of the complete URL followed by .jpg. Keep outside the 24-hour cache and refresh when assets change. |
| OWEG_EXPORT_LOCAL_DIR | Development only. Private absolute directory shared by local API and worker. Set outside all public directories. |
| OWEG_EXPORT_DATABASE_URL | Development only. Optional PostgreSQL URL on 127.0.0.1 for the export queue and catalogue. Set in the ignored .env.local file alongside OWEG_EXPORT_LOCAL_DIR. |

For a private bucket, block public access and set a one-day lifecycle rule on `product-catalogue/`. Grant the worker PutObject and the signing principal GetObject for this prefix. The API returns a 60-second signed link after checking the requesting administrator. The browser downloads directly from S3. Development uses authenticated streaming from the private local directory when no export bucket is configured.

For public links, verify anonymous GET on a dummy object under `product-catalogue/` and grant the worker PutObject and DeleteObject on that prefix. Only an authorized catalogue admin can request an export or retrieve its link through the API. The resulting direct URL is a shareable snapshot, including listed prices and stock indicators. The worker removes completed public reports after 24 hours on its hourly cleanup cycle. Offline workers, failed deletions and bucket versioning can extend retention. Keep a prefix-specific lifecycle rule if available. Do not use this mode for vendor, order, customer or financial reports.

### Installation and rollout

1. Install dependencies with `npm ci`. Build the backend with `npm run build` and the standalone dashboard with `npm run build:admin` in their respective build environments.
2. Run `npm run export:install` once against the intended database using a migration role. The install transaction creates the export tables and statement-level invalidation triggers. The role must be able to add triggers on the catalogue tables. Normal HTTP handlers never execute DDL. The install takes short table locks with a three-second lock timeout. Retry during a quiet period if it times out.
3. Configure storage and run the compiled worker independently of the API, for example `pm2 start scripts/export-worker.cjs --name oweg-export-worker --time`. Start with one instance. The worker reads the same environment as Medusa and uses a separate three-connection pool. The lane lock prevents two instances from generating the same catalogue concurrently.
4. Release the API and dashboard after the worker is healthy. Check the Products toolbar, one filtered export and a second download of the same data. Verify permissions with a catalogue admin and an unrelated role. Confirm the signed link expires and the bucket denies public reads.

For local testing, set OWEG_EXPORT_DATABASE_URL and OWEG_EXPORT_LOCAL_DIR in .env.local and restart Medusa. The API and worker use the same local export database. The worker's --dev flag requires loopback PostgreSQL and a private local directory. Run `npm run export:install -- --dev`, then `npm run export:worker -- --dev`. The local database needs the catalogue tables and data before installation. A snapshot is static. The Products list and Admin login still use Medusa's DATABASE_URL, so filters and prices may differ if the two databases contain different data. Use the same local database for both when testing filters or stock changes. After changing the dashboard patch, restart the local admin development server to load the rebuilt bundle.

## Request and worker lifecycle

- `POST /admin/product-exports` accepts a strict JSON filter object. The shared admin middleware requires an active superadmin or catalogue administrator with catalog or catalog.products. API keys and other roles are denied. Requests are scoped to the authenticated account. A ready job returns 200, pending work returns 202, invalid filters return 400 and rate limits return 429 with Retry-After. Missing storage or an offline worker returns 503.
- `GET /admin/product-exports` returns the latest request for that administrator. `GET /admin/product-exports/{id}` returns its status. Add `?download=1` for an authorized download. An unrelated account receives 404 even with a valid job ID. Never expose a file key in a status response.
- One short PostgreSQL transaction serializes admission, associates each requester with the job, and deduplicates the normalized filters. The queue holds at most 20 jobs. A user can start three distinct new jobs per ten minutes. Identical requests reuse the active job or a fresh cached file. Additional per-process limits are 15 requests, 60 status reads and 15 download requests per minute per admin. The dashboard starts polling at two seconds and backs off to ten.
- A worker heartbeat expires after 45 seconds. A PostgreSQL advisory lock covers the entire worker lane. The worker claims queued jobs or recovers the previous running job after the lock is released. The attempt number fences completion and filenames. A crash can be recovered up to three attempts. Other failures are recorded as failed and can be retried with Export. The worker runs cleanup hourly.
- A repeatable-read transaction reads 250 offers at a time, with a 20-second SQL statement timeout and a 10,000-offer cap. It releases the database snapshot before thumbnail downloads. A report can be reused for five minutes only if its snapshot still covers the committed catalogue changes and no active price list boundary has passed. The change table uses statement-level triggers and transaction visibility to avoid a hot shared counter. Completed job records and download grants expire after 24 hours.
- The worker downloads at most four images concurrently. It rejects redirects, unknown hosts, URL credentials, query strings and unsupported formats. Source files are limited to 5 MiB and 16 megapixels. The 180-second thumbnail phase and 48 MiB embedded-image budget limit resource use. Missing images are marked in the workbook and counted in the completion message. The local thumbnail cache uses a URL hash and 24-hour expiry. Hourly cleanup trims it to 128 MiB. Use immutable image URLs whenever the file changes.
- ExcelJS builds the workbook in memory because an image-bearing ExcelJS worksheet cannot use the streaming writer. Keep the worker separate and monitor RSS and CPU. The reference dataset of 1,686 rows and 1,443 unique thumbnails produced a roughly 5.5 MB workbook with preprocessed images. This is a local benchmark, not a production latency guarantee.

### Hostinger first deployment

Use the PM2 account that runs medusa-api. Confirm its working directory with `pm2 describe medusa-api`. The commands below assume the checkout is /var/www/oweg/oweg-ecommerce and PM2 starts Medusa from my-medusa-store. Use the same database as the running API. The worker reads .env.local before .env, so verify the effective settings privately before installing. Keep production credentials out of Git and Vercel.

1. Choose the private or public storage setup above. Put OWEG_EXPORT_BUCKET and OWEG_EXPORT_SITE_URL=https://oweg.in in the Hostinger backend environment. For public catalogue links set OWEG_EXPORT_PUBLIC_LINKS=true on both processes and use the existing S3_BUCKET value for OWEG_EXPORT_BUCKET. If needed set OWEG_EXPORT_IMAGE_HOSTS to the exact public media hostnames.
2. Check that the checkout is clean, that the expected PR is merged and that the production database has a recent backup. Run the following commands in order during a quiet period. Stop on error.

```bash
cd /var/www/oweg/oweg-ecommerce/my-medusa-store
git status --short --branch
git pull --ff-only origin master
git log -1 --oneline
node -v
npm ci --include=dev --no-audit --no-fund
NODE_ENV=production npm run build
test -f .medusa/server/src/lib/exports/worker.js
test -f .medusa/server/src/lib/exports/schema.js
NODE_ENV=production npm run export:install
pm2 list
```

3. If oweg-export-worker is absent, run `NODE_ENV=production pm2 start scripts/export-worker.cjs --name oweg-export-worker --cwd "$PWD" --time --restart-delay 5000`. If it already exists, use `NODE_ENV=production pm2 restart oweg-export-worker --update-env`. Confirm the worker stays online, then restart medusa-api and save the process list.

```bash
pm2 logs oweg-export-worker --lines 30 --nostream
pm2 restart medusa-api --update-env
curl -fsS http://127.0.0.1:9000/health
pm2 list
pm2 save
```

4. Check the Vercel ecomm-admin deployment for the same commit. Its root is my-medusa-store and its build command is npm run build:admin. Reload Products, try a small filtered Excel export and check the worker log for a ready entry. Confirm thumbnails and prices in the downloaded workbook, then try the full catalogue. A cold cache can take longer than a repeat download.

## Diagnostics and recovery

Use `pm2 logs oweg-export-worker` to inspect job completion and failures. Logs include job IDs, counts and file sizes. Do not log customer data or signed links. Check worker health and queue age with read-only queries.

```sql
SELECT kind, last_seen, now() - last_seen AS heartbeat_age FROM oweg_export_workers;
SELECT kind, state, count(*), min(created_at) AS oldest FROM oweg_export_jobs GROUP BY kind, state;
```

For a stale heartbeat, verify the process, database connectivity, bucket configuration and disk space before restarting the worker. A failed or missing thumbnail calls for checking the image host allowlist and original media. A failed download calls for checking the bucket region, GetObject permission, object age and signing credentials. Never reset a running job by hand while a worker has the lane lock. For rollback, restore the previous admin release first, stop the export worker, and retain the catalogue and export data. A database administrator can retire the triggers in a separate reviewed migration after the feature is permanently disabled.

## Tests and future reports

Run `npm run test:exports`, `npm run test:admin-access`, `npx tsc --noEmit` and `npm run build:admin`. For staging, compare a representative workbook to the reference layout. Validate a leading-zero SKU, duplicate seller offers, a missing image, an unavailable product and changed prices. Test ten simultaneous identical exports and a worker restart. Measure catalogue and checkout response times during a cold export before production rollout.

The product implementation lives in `src/lib/exports`. The dashboard hook is in `src/admin/components/product-export.tsx` and the version-specific toolbar integration is in `scripts/patch-product-export.cjs`. After a Medusa upgrade, check both the standard and configurable tables and the CSV link.

Future modules can reuse the jobs, request grants, lifecycle and storage pattern. Only the product catalogue is enabled today.

1. Add a versioned report kind and its own strict filter schema and authorization rule. For vendor reports derive vendor identity from the authenticated session and include it in the deduplication key and SQL predicates. Never share a report between different vendor scopes.
2. Add a dedicated data reader, freshness rules and formatter. Reuse the queue and signed-download contract, with the new report's permission checks on every request, status poll and download.
3. Allocate a separate advisory-lock lane for small reports so they can proceed while a catalogue is processing images. Add a worker heartbeat for that kind and keep limits independent. Use a streaming writer for tabular reports without embedded pictures.
4. Add tests for access isolation, output format, retry, expiry and cross-tenant cache separation. Document the new report's data sources and retention period before rollout.
