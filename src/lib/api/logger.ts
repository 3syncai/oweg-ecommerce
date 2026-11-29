type LogLevel = "info" | "warn" | "error"

const SENSITIVE_KEY = /pass(word)?|token|secret|authorization|cookie|otp|signature|api[-_]?key|card|cvv/i

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1)])
  )
}

export function log(level: LogLevel, event: string, metadata?: Record<string, unknown>) {
  const payload = {
    level,
    event,
    ts: new Date().toISOString(),
    ...(metadata ? { metadata: redact(metadata) } : {}),
  }

  if (level === "error") {
    console.error(JSON.stringify(payload))
    return
  }
  if (level === "warn") {
    console.warn(JSON.stringify(payload))
    return
  }
  console.log(JSON.stringify(payload))
}
