const path = require("node:path")
const root = path.resolve(__dirname, "..")
require("dotenv").config({ path: path.join(root, ".env.local") })
require("dotenv").config({ path: path.join(root, ".env") })

async function main() {
  const { Pool } = require("pg")
  let database = process.env.DATABASE_URL
  let directory = path.join(root, ".medusa/server/src/lib/exports")
  if (process.argv.includes("--dev")) {
    if (process.env.NODE_ENV === "production") throw new Error("Use a compiled worker in production")
    database = process.env.OWEG_EXPORT_DATABASE_URL || database
    if (!database || new URL(database).hostname !== "127.0.0.1" || !process.env.OWEG_EXPORT_LOCAL_DIR) {
      throw new Error("Local exports require loopback PostgreSQL and private local storage")
    }
    require("ts-node").register({ transpileOnly: true, project: path.join(root, "tsconfig.json") })
    directory = path.join(root, "src/lib/exports")
  }
  if (!database) throw new Error("DATABASE_URL is required")
  const pool = new Pool({ connectionString: database, max: 3, connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000, application_name: "oweg-export-worker" })
  pool.on("error", () => console.error("[export] database connection closed"))
  try {
    if (process.argv.includes("--install")) {
      const { installExportSchema } = require(path.join(directory, "schema"))
      const client = await pool.connect()
      try {
        await client.query("BEGIN")
        await client.query("SET LOCAL lock_timeout='3s'")
        await client.query("SELECT pg_advisory_xact_lock(74231, 3)")
        await installExportSchema(client)
        await client.query("COMMIT")
        console.log("Export schema installed")
      } catch (error) {
        await client.query("ROLLBACK")
        throw error
      } finally {
        client.release()
      }
      return
    }
    const { storageConfigured } = require(path.join(directory, "storage"))
    if (!storageConfigured()) throw new Error("Private export storage is not configured")
    const { runOneExport, cleanupExports } = require(path.join(directory, "worker"))
    let stopping = false
    let cleanupAt = 0
    for (const signal of ["SIGTERM","SIGINT"]) process.on(signal, () => { stopping = true })
    while (!stopping) {
      try {
        if (Date.now() >= cleanupAt) {
          await cleanupExports(pool)
          cleanupAt = Date.now() + 3600000
        }
        const worked = await runOneExport(pool)
        if (process.argv.includes("--once")) break
        if (!worked) await new Promise(resolve => setTimeout(resolve, 3000))
      } catch (error) {
        if (process.argv.includes("--once")) throw error
        console.error("[export] worker tick failed", error.code || error.name)
        await new Promise(resolve => setTimeout(resolve, 10000))
      }
    }
  } finally {
    await pool.end()
  }
}
main().catch(error => { console.error("[export]", error.message); process.exitCode = 1 })
