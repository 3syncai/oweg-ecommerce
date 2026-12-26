"use client";

import type { ReactNode } from "react";
import type { TrackerStep } from "@/lib/order-types";
import { formatOrderDateTime } from "@/lib/order-utils";
import { cn } from "@/lib/utils";

type OrderVerticalTimelineProps = {
  steps: TrackerStep[];
  shippingDetails?: ReactNode;
};

export default function OrderVerticalTimeline({ steps, shippingDetails }: OrderVerticalTimelineProps) {
  const shippedIndex = steps.findIndex((step) => step.key === "shipped");
  return (
    <ol aria-label="Order progress" className="m-0 list-none p-0">
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        const isCancelled = step.tone === "cancelled";
        return (
          <li key={`${step.key}-${index}`} className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-3 sm:grid-cols-[20px_minmax(0,1fr)] sm:gap-4" aria-current={step.current ? "step" : undefined}>
            <div className="relative flex justify-center" aria-hidden="true">
              {!isLast ? <span className={cn("absolute bottom-0 top-3 w-0.5", step.active && !isCancelled ? "bg-[#318443]" : "bg-slate-200")} /> : null}
              <span className={cn("relative z-10 mt-1.5 h-3 w-3 rounded-full border-2 bg-white", isCancelled ? "border-rose-500 bg-rose-500" : step.active ? "border-[#318443] bg-[#318443]" : "border-slate-300", step.current && !isCancelled && "ring-4 ring-green-50")} />
            </div>
            <div className={cn("min-w-0 pb-6 sm:pb-7", isLast && "pb-0")}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className={cn("text-sm font-semibold leading-6 sm:text-[15px]", isCancelled ? "text-rose-700" : step.active ? "text-slate-900" : "text-slate-400")}>{step.label}</p>
                {step.timestamp ? <time className="text-xs text-slate-500" dateTime={step.timestamp}>{formatOrderDateTime(step.timestamp)}</time> : null}
              </div>
              {step.description ? <p className={cn("mt-0.5 text-xs leading-5 sm:text-[13px]", step.active ? "text-slate-600" : "text-slate-400")}>{step.description}</p> : null}
              {index === shippedIndex ? shippingDetails : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
