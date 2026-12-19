const WEAK = new Set(["supersecret", "secret", "changeme", "change-me", "password", "dev-jwt-secret", "dev-cookie-secret", "generate-with-openssl-rand-hex-32"])

/** Reads JWT_SECRET; in production it must be >= 32 chars and not a known placeholder. */
export function getJwtSecret(purpose: string): string {
  const secret = process.env.JWT_SECRET?.trim()
  if (!secret) {
    throw new Error(`JWT_SECRET is required — refusing to sign/verify ${purpose} with a default secret`)
  }
  if (process.env.NODE_ENV === "production" && (secret.length < 32 || WEAK.has(secret))) {
    throw new Error(`JWT_SECRET is too weak for production (${purpose}); use at least 32 random characters`)
  }
  return secret
}
