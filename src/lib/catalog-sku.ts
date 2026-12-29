/** Resolve seller-specific inventory codes to the public SKU used in catalogue exports. */
export function publicCatalogSku(raw: unknown, metadata?: Record<string, unknown> | null) {
  if (typeof raw !== "string" || !raw.trim()) return;
  const aliases = metadata?.catalog_skus as Record<string, string> | undefined;
  const sku = (aliases?.[raw] ?? raw).trim();
  return sku && !/^OWEG-OFFER-/i.test(sku) ? sku : undefined;
}
