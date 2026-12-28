# Product thumbnails

The standalone worker uses the existing Medusa PostgreSQL connection and product image bucket. It scans published, approved products and their active variants, so admin, vendor and bulk-import changes follow the same path. The worker reads the product thumbnail or first gallery image, plus variant thumbnails. Product detail pages and Excel exports keep their original URLs.

## Hostinger

Use a separate release directory for this branch. Build with the backend dependencies installed, including TypeScript. Run the worker with the existing backend environment (`DATABASE_URL`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`). The script also reads `.env.local` and `.env` in this release. Keep those files outside Git.

From the new release's `my-medusa-store` directory:

```sh
npm run test:thumbnails
npm run thumbnails:build
npm run thumbnails:worker -- --plan
```

The test also imports the storefront helper, so install the repository root dependencies for tests. The worker build itself only needs the backend dependencies. It writes to `.medusa/thumbnail-worker` and requires no Medusa API restart or schema migration.

The plan reads the catalogue and lists objects without writes. The worker needs ListBucket restricted to `product-thumbnails/v1/` and PutObject under that prefix. Serve just the generated WebP files through the existing public media URL or CDN. Keep the private export and vendor document paths protected. The worker sets no public ACL.

Run a single batch and compare the next plan before starting the background service.

```sh
npm run thumbnails:worker -- --once
npm run thumbnails:worker -- --plan
pm2 start scripts/product-thumbnail-worker.cjs --name oweg-product-thumbnails --restart-delay 30000
pm2 logs oweg-product-thumbnails --lines 25
```

The worker takes one PostgreSQL advisory lock, processes up to 20 sources serially per pass, waits one second between images and sleeps for a minute between passes. It re-lists the prefix hourly and on restart. New URLs are picked up on the next scan, subject to the backlog. Failed sources retry after 30 minutes. Keep a single PM2 process. Check the logs for repeated failures before enabling the storefront.

## Storefront activation

Verify a generated file returns HTTP 200 and `image/webp` from the public media origin. Set `NEXT_PUBLIC_PRODUCT_THUMBNAIL_BASE_URL` in Vercel to that HTTPS origin, without the `product-thumbnails/v1/` suffix, and rebuild. Use the preview environment first. The setting contains a public URL only.

The worker and browser use `product-thumbnails/v1/<sha256 of normalized URL>/<width>.webp` for 240, 480 and 720 px. Smaller originals are never enlarged. The browser selects the size and falls back to the original if a thumbnail is missing. Until backfill finishes, missing files can cause an extra request. Local paths, signed URLs and non-HTTPS images use their original URLs.

Use a new source URL whenever replacing an image. Reusing the same URL keeps the old object and browser cache. The worker never deletes existing files. To roll back, remove the public variable and rebuild the storefront, then stop `oweg-product-thumbnails` in PM2.
