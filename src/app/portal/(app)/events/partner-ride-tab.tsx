"use client";

import Link from "next/link";
import type { TabData } from "@/hooks/use-tab-data";
import type { EventRow } from "./event-badges";
import type { EventRegistrantsData } from "./registrants-actions";
import {
  partnerRideHref,
  rideFigures,
  type EventRide,
} from "@/lib/partner-ride-bookings";
import { offeredRideMethods, partnerRideGaps } from "@/lib/partner-ride";
import { formatCurrency } from "@/lib/format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { ReadOnlyField } from "@/components/ui/read-only-field";
import { ViewerTime } from "@/components/viewer-time";
import { TabLoadingSkeleton } from "@/components/portal/tab-loading-skeleton";

/** Where the bookings stand (#2005), and the way to the list. */
function RideSummary({
  eventId,
  registrants,
}: {
  eventId: string;
  registrants: TabData<EventRegistrantsData>;
}) {
  const { data, loadError } = registrants;
  if (loadError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{loadError}</AlertDescription>
      </Alert>
    );
  }
  if (data === undefined) return <TabLoadingSkeleton />;

  return (
    <div className="flex flex-col gap-4">
      {data.ride ? (
        <RideFigures ride={data.ride} />
      ) : (
        <p className="app-muted text-sm">
          Could not load the bookings. Please try again.
        </p>
      )}
      <div>
        <Button
          variant="secondary"
          nativeButton={false}
          render={<Link href={partnerRideHref(eventId)} />}
        >
          Open partner ride
        </Button>
      </div>
    </div>
  );
}

/** Shared with the ride page, so the card and the page can't disagree. */
export function RideFigures({ ride }: { ride: NonNullable<EventRide> }) {
  const figures = rideFigures(ride);
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {[
        { label: "Seats held", value: `${figures.held} of ${figures.total}` },
        {
          label: "Seats confirmed",
          value: `${figures.confirmed} of ${figures.total}`,
        },
        { label: "Payments to check", value: String(figures.toCheck) },
        {
          label: "Waivers outstanding",
          value: String(figures.waiversOutstanding),
        },
        ...(figures.refundsDue > 0
          ? [{ label: "Refunds due", value: String(figures.refundsDue) }]
          : []),
      ].map((figure) => (
        <div
          key={figure.label}
          className="flex flex-col gap-1 rounded-lg border px-3 py-2"
        >
          <dt className="app-muted text-xs">{figure.label}</dt>
          <dd className="text-xl font-semibold tabular-nums">{figure.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The event's Partner ride card: how the bookings stand (#2005) and the ride on
 * offer (#2003). Listed only on an event with Offer a partner ride on.
 */
export function PartnerRideTab({
  event,
  registrants,
}: {
  event: EventRow;
  registrants: TabData<EventRegistrantsData>;
}) {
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
      <RideSummary eventId={event.id} registrants={registrants} />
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
