const path = require("node:path")
const { setTimeout: delay } = require("node:timers/promises")
const { Pool } = require("pg")
const root = path.resolve(__dirname, "..")
for (const file of [".env.local", ".env"]) {
  require("dotenv").config({ path: path.join(root, file) })
}

async function main() {
  const flags = process.argv.slice(2)
  if (flags.some(flag => !["--plan", "--once", "--dev"].includes(flag))) {
    throw new Error("Supported options are --plan, --once and --dev")
  }
  let directory = path.join(root, ".medusa/thumbnail-worker")
  if (flags.includes("--dev")) {
    require("ts-node").register({ transpileOnly: true, project: path.join(root, "tsconfig.json") })
    directory = path.join(root, "src/lib")
  }
  const { catalogueImages, existingKeys, pendingImages, processBatch } = require(path.join(directory, "product-thumbnails"))
  const { getS3Client } = require(path.join(directory, "s3-access"))
  const storage = getS3Client()
  if (!process.env.DATABASE_URL || !storage) throw new Error("DATABASE_URL and the existing S3 configuration are required")
  const { client, bucket } = storage
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 8000,
    statement_timeout: 15000, application_name: "oweg-product-thumbnails",
  })
  const shutdown = new AbortController()
  const stop = () => shutdown.abort()
  const stopped = () => shutdown.signal.aborted
  process.on("SIGTERM", stop)
  process.on("SIGINT", stop)
  const db = await pool.connect()
  db.on("error", stop)
  try {
    const { rows } = await db.query("SELECT pg_try_advisory_lock(74231, 4) AS locked")
    if (!rows[0].locked) throw new Error("A thumbnail worker is already running")
    const retryAfter = new Map()
    let keys = await existingKeys(client, bucket)
    let refreshAt = Date.now() + 3600000
    while (!stopped()) {
      const urls = await catalogueImages(db)
      if (flags.includes("--plan")) {
        console.log("[thumbnail] read-only plan", { sources: urls.length, pending: pendingImages(urls, keys).size })
        break
      }
      if (Date.now() >= refreshAt) {
        keys = await existingKeys(client, bucket)
        refreshAt = Date.now() + 3600000
      }
      const result = await processBatch(client, bucket, keys, urls, retryAfter, stopped)
      if (result.attempted) console.log("[thumbnail]", result)
      if (flags.includes("--once") || stopped()) break
      await delay(60000, undefined, { signal: shutdown.signal }).catch(error => {
        if (error.name !== "AbortError") throw error
      })
    }
  } finally {
    db.release(true)
    await pool.end()
    client.destroy()
  }
}
main().catch(error => {
  console.error("[thumbnail] worker stopped", error.code || error.name)
  process.exitCode = 1
})
