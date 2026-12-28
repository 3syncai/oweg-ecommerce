"use client";

import Image from "next/image";
import { useState } from "react";
import thumbnails from "@/lib/product-thumbnails.json";

const sources: Readonly<Record<string, string>> = thumbnails;

type ProductThumbnailProps = {
  src: string;
  alt: string;
  sizes: string;
  className: string;
  onError?: () => void;
};

export function ProductThumbnail({ src, alt, sizes, className, onError }: ProductThumbnailProps) {
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const srcSet = src !== failedThumbnail && Object.hasOwn(sources, src) ? sources[src] : undefined;
  const image = (
    <Image
      src={src}
      alt={alt}
      fill
      className={className}
      sizes={sizes}
      onError={srcSet ? () => setFailedThumbnail(src) : onError}
    />
  );

  // Products added after the last thumbnail build keep their original image.
  if (!srcSet) return image;
  return (
    <picture>
      <source type="image/webp" srcSet={srcSet} sizes={sizes} />
      {image}
    </picture>
  );
}
