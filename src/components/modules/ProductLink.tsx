"use client";

import type { ComponentProps } from "react";
import Link, { useLinkStatus } from "next/link";

function OpeningStatus() {
  const { pending } = useLinkStatus();
  return (
    <span className="sr-only" role="status" data-product-opening={pending || undefined}>
      {pending ? "Opening product…" : ""}
    </span>
  );
}

export function ProductLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} data-product-link="">
      {children}
      <OpeningStatus />
    </Link>
  );
}
