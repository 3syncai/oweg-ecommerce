import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

// Keep the key contract in sync with my-medusa-store/src/lib/product-thumbnails.ts.
// Only the original URL identifies the image, so different sellers can share it.
export function thumbnailSrcSet(source: string, base = process.env.NEXT_PUBLIC_PRODUCT_THUMBNAIL_BASE_URL) {
  if (!base || !source.startsWith("https://") || source.length > 2048) return undefined;
  try {
    const url = new URL(source);
    const storage = new URL(base);
    if (url.username || url.password || url.port || source.includes("?") || source.includes("#")) return undefined;
    if (storage.protocol !== "https:" || storage.username || storage.password || storage.search || storage.hash) {
      return undefined;
    }
    const id = bytesToHex(sha256(url.href));
    const root = storage.href.replace(/\/$/, "");
    return [240, 480, 720].map(width => `${root}/product-thumbnails/v1/${id}/${width}.webp ${width}w`).join(", ");
  } catch {
    return undefined;
  }
}
