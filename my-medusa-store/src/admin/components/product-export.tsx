import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "@medusajs/ui"
import { getAdminAuthHeaders } from "../lib/admin-auth-fetch"
import { getAdminBackendUrl } from "../lib/admin-backend"

type Job = {
  id: string
  state: "queued" | "running" | "ready" | "failed"
  rows: number | null
  missingImages: number | null
  message?: string
}

const endpoint = "/admin/product-exports"

function filtersForExport(search: string) {
  const params = new URLSearchParams(search)
  const filters: Record<string, unknown> = {}
  for (const key of ["category_id", "collection_id", "type_id", "tag_id", "sales_channel_id", "id", "status"]) {
    const value = params.get(key)
    if (value) filters[key] = value.split(",")
  }
  for (const key of ["created_at", "updated_at"]) {
    const value = params.get(key)
    if (value) filters[key] = JSON.parse(value)
  }
  if (params.get("q")) filters.q = params.get("q")
  return filters
}

async function request(path: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch(getAdminBackendUrl() + endpoint + path, {
    signal, credentials: "include", cache: "no-store",
    headers: getAdminAuthHeaders(body ? { "Content-Type": "application/json" } : undefined),
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.message || "Unable to export products. Try again.")
  }
  return response
}

async function download(job: Job, signal: AbortSignal) {
  const response = await request("/" + job.id + "?download=1", signal)
  const link = document.createElement("a")
  link.rel = "noopener noreferrer"
  link.referrerPolicy = "no-referrer"
  if (response.headers.get("content-type")?.includes("application/json")) {
    const { url } = await response.json()
    const parsed = new URL(url)
    if (parsed.protocol !== "https:") throw new Error("Invalid export link")
    link.href = parsed.href
  } else {
    link.href = URL.createObjectURL(await response.blob())
    link.download = "OWEG-Product-Catalogue.xlsx"
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  }
  link.click()
  toast.success("Catalogue ready", {
    description: `${job.rows} rows${job.missingImages ? ` · ${job.missingImages} missing thumbnails` : ""}`,
  })
}

export function useProductExport(search: string, enabled = true) {
  const [job, setJob] = useState<Job | null>(null)
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  const run = useCallback(async (mode: "resume" | "new" | "download", existing?: Job) => {
    if (current.current && mode !== "new") return
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    if (mode !== "resume") setBusy(true)
    try {
      let active: Job | null = existing ?? await (await request("", signal,
        mode === "new" ? filtersForExport(search) : undefined)).json()
      if (!active || signal.aborted) return
      setJob(active)
      let delay = 2000
      while (active.state === "queued" || active.state === "running") {
        setBusy(true)
        await new Promise(resolve => setTimeout(resolve, delay))
        if (signal.aborted) return
        active = await (await request("/" + active.id, signal)).json() as Job
        if (signal.aborted) return
        setJob(active)
        delay = Math.min(10000, delay + 1000)
      }
      if (active.state === "failed") throw new Error(active.message || "Unable to prepare the catalogue.")
      if (mode !== "resume") await download(active, signal)
    } catch (error) {
      if (!signal.aborted && mode !== "resume") toast.error(error instanceof Error ? error.message : "Export failed")
    } finally {
      if (current.current === controller) {
        current.current = null
        setBusy(false)
      }
    }
  }, [search])

  useEffect(() => {
    setJob(null)
    setBusy(false)
    if (!enabled) return
    void run("resume")
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [run, enabled])
  const actions = [{ label: busy ? "Preparing Excel…" : "Export", disabled: busy, onClick: () => void run("new") }]
  if (job?.state === "ready" && !busy) {
    actions.push({ label: "Download last Excel", disabled: false, onClick: () => void run("download", job) })
  }
  return actions
}
