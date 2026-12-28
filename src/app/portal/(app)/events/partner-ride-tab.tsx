"use client";

import type { EventRow } from "./event-badges";
import { offeredRideMethods, partnerRideGaps } from "@/lib/partner-ride";
import { formatCurrency } from "@/lib/format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { ReadOnlyField } from "@/components/ui/read-only-field";
import { ViewerTime } from "@/components/viewer-time";

/**
 * The event's Partner ride card (#2003): the ride on offer. Listed only on an
 * event with Offer a partner ride on.
 */
export function PartnerRideTab({ event }: { event: EventRow }) {
  const ride = event.partner_ride;
  if (!ride) {
    return (
      <p className="app-muted text-sm">
        No ride set up yet. Add the company, price and seats in this card&apos;s
        settings.
      </p>
    );
  }

  const tenantMethods = event.ride_payment_methods ?? [];
  const methods = offeredRideMethods(ride, tenantMethods);
  const gaps = partnerRideGaps(ride, tenantMethods);

  return (
    <FieldGroup>
      {gaps.length > 0 && (
        <Alert>
          <AlertDescription>
            {gaps.map((gap) => (
              <p key={gap}>{gap}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 sm:grid-cols-3">
        <ReadOnlyField label="Company" htmlFor="ride-view-company">
          {ride.company_name}
        </ReadOnlyField>
        <ReadOnlyField label="Price per seat" htmlFor="ride-view-price">
          {formatCurrency(ride.price_per_seat)}
        </ReadOnlyField>
        <ReadOnlyField label="Seats available" htmlFor="ride-view-seats">
          {ride.seats}
        </ReadOnlyField>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <ReadOnlyField label="Pickup" htmlFor="ride-view-pickup">
          <span className="whitespace-pre-line">
            {ride.pickup_details ?? "—"}
          </span>
        </ReadOnlyField>
        <ReadOnlyField label="Return" htmlFor="ride-view-return">
          <span className="whitespace-pre-line">
            {ride.return_details ?? "—"}
          </span>
        </ReadOnlyField>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <ReadOnlyField label="Payment deadline" htmlFor="ride-view-deadline">
          {ride.payment_deadline ? (
            <ViewerTime
              iso={ride.payment_deadline}
              fallbackZone={event.timezone}
            />
          ) : (
            "When the event starts"
          )}
        </ReadOnlyField>
        <ReadOnlyField label="Payment methods" htmlFor="ride-view-methods">
          {methods.map((method) => method.label).join(", ") || "—"}
        </ReadOnlyField>
      </div>
      <ReadOnlyField label="Company's waiver link" htmlFor="ride-view-waiver">
        {ride.waiver_url ? (
          <a
            href={ride.waiver_url}
            target="_blank"
            rel="noreferrer"
            className="break-all underline underline-offset-4"
          >
            {ride.waiver_url}
          </a>
        ) : (
          "—"
        )}
      </ReadOnlyField>
      <ReadOnlyField
        label="Waiver instructions"
        htmlFor="ride-view-waiver-text"
      >
        <span className="whitespace-pre-line">
          {ride.waiver_instructions ?? "—"}
        </span>
      </ReadOnlyField>
    </FieldGroup>
  );
}
