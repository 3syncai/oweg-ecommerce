import { readFileSync } from "node:fs"
import { parse } from "dotenv"
import { Pool } from "pg"
import { getSharedDbPool } from "../db-pool"

// Medusa's development loader reads .env. Scope the local override to exports only.
if (process.env.NODE_ENV !== "production") {
  try {
    const config = parse(readFileSync(".env.local"))
    for (const [key, value] of Object.entries(config)) {
      if (key.startsWith("OWEG_EXPORT_")) process.env[key] ??= value
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
}

let localPool: Pool | undefined
export function getExportPool() {
  const url = process.env.OWEG_EXPORT_DATABASE_URL
  if (!url || process.env.NODE_ENV === "production") return getSharedDbPool()
  if (new URL(url).hostname !== "127.0.0.1" || !process.env.OWEG_EXPORT_LOCAL_DIR) {
    throw new Error("Local exports require loopback PostgreSQL and private local storage")
  }
  if (!localPool) {
    localPool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 5000 })
    localPool.on("error", () => console.error("[export] local database connection closed"))
  }
  return localPool
}
