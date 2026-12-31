"use client";

import { useState } from "react";
import { formatShipmentEventDate, sortShipmentEvents, type CustomerShipment } from "@/lib/order-shipment-tracking";
import { SHOW_CUSTOMER_COURIER_DETAILS } from "@/lib/customer-tracking-privacy";

const PREVIEW_COUNT = 2;

function ShipmentUpdateList({ shipment, showId }: { shipment: CustomerShipment; showId: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const events = sortShipmentEvents(shipment.events);
  const visible = expanded ? events : events.slice(0, PREVIEW_COUNT);
  const hidden = events.length - PREVIEW_COUNT;

  return (
    <section aria-label={SHOW_CUSTOMER_COURIER_DETAILS ? `Updates for ${shipment.courier || "shipment"}` : "Shipment updates"} className="min-w-0">
      <div className="mb-2.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-semibold text-slate-800">
          {SHOW_CUSTOMER_COURIER_DETAILS ? (shipment.courier || "Delivery partner") : "Delivery updates"}
        </span>
        {SHOW_CUSTOMER_COURIER_DETAILS && showId ? <span className="break-all text-[11px] text-slate-500">{shipment.awb}</span> : null}
      </div>
      {events.length ? (
        <>
          <ol className="m-0 space-y-3.5 p-0">
            {visible.map((event, index) => {
              const when = formatShipmentEventDate(event.date);
              const location = event.location && !/^(na|n\/a)$/i.test(event.location) ? event.location : null;
              return (
                <li key={`${event.date || "event"}-${index}`} className="list-none">
                  <p className="break-words text-xs font-medium leading-5 text-slate-800 sm:text-[13px]">{event.activity || event.status || "Shipment update"}</p>
                  {location || when ? <p className="mt-0.5 break-words text-[11px] leading-5 text-slate-500 sm:text-xs">{[location, when].filter(Boolean).join(" · ")}</p> : null}
                </li>
              );
            })}
          </ol>
          {hidden > 0 ? (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded((open) => !open)} className="mt-3 inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-[#28652d] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700">
              {expanded ? "Show fewer updates" : `View all ${events.length} updates`}
              <span aria-hidden="true">{expanded ? "↑" : "↓"}</span>
            </button>
          ) : null}
        </>
      ) : <p className="text-xs leading-5 text-slate-500">Courier updates will appear here when available.</p>}
    </section>
  );
}

export default function ShipmentUpdates({ shipments }: { shipments: CustomerShipment[] }) {
  if (!shipments.length) return null;
  return (
    <div className="mt-4 space-y-5" aria-label="Shipment tracking updates">
      {shipments.map((shipment) => <ShipmentUpdateList key={shipment.key} shipment={shipment} showId={shipments.length > 1} />)}
    </div>
  );
}
