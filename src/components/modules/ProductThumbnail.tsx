"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { thumbnailSrcSet } from "@/lib/product-thumbnail-url";

type ProductThumbnailProps = {
  src: string;
  alt: string;
  sizes: string;
  className: string;
  onError?: () => void;
};

export function ProductThumbnail({ src, alt, sizes, className, onError }: ProductThumbnailProps) {
  const [failed, setFailed] = useState<string>();
  const candidates = useMemo(() => thumbnailSrcSet(src), [src]);
  const srcSet = failed === src ? undefined : candidates;
  const image = (
    <Image
      src={src}
      alt={alt}
      fill
      className={className}
      sizes={sizes}
      onError={srcSet ? () => setFailed(src) : onError}
    />
  );
  // A new product may be visible before the worker finishes. Retry the original once.
  if (!srcSet) return image;
  return (
    <picture>
      <source type="image/webp" srcSet={srcSet} sizes={sizes} />
      {image}
    </picture>
  );
}
