"use client";

import Link from "next/link";
import type { TabData } from "@/hooks/use-tab-data";
import type { EventRow } from "./event-badges";
import type { EventRegistrantsData } from "./registrants-actions";
import {
  partnerRideHref,
  rideFigures,
  rideStopCounts,
  type EventRide,
} from "@/lib/partner-ride-bookings";
import { offeredRideMethods, partnerRideGaps } from "@/lib/partner-ride";
import { parseRideStops, rideStopText } from "@/lib/ride-riders";
import { parseRideWaiverSource, RIDE_WAIVER_SOURCES } from "@/lib/ride-waiver";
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
        <>
          <RideFigures ride={data.ride} />
          <RideStopCounts ride={data.ride} />
        </>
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
        ...(ride.waiverSource === "none"
          ? []
          : [
              {
                label: "Waivers outstanding",
                value: String(figures.waiversOutstanding),
              },
            ]),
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

/** How many riders to expect at each stop (#2015). Nothing without stops. */
export function RideStopCounts({ ride }: { ride: NonNullable<EventRide> }) {
  const counts = rideStopCounts(ride);
  if (counts.length === 0) return null;
  return (
    <section aria-label="Riders at each stop" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Riders at each stop</h3>
      <ul className="divide-y rounded-lg border">
        {counts.map(({ key, label, confirmed, unconfirmed }) => (
          <li
            key={key}
            className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2 text-sm"
          >
            <span className="min-w-0 break-words">{label}</span>
            <span className="tabular-nums">
              <strong className="font-semibold">
                {confirmed + unconfirmed}
              </strong>{" "}
              <span className="app-muted">
                ({confirmed} confirmed, {unconfirmed} not yet)
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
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
  const gaps = partnerRideGaps(
    ride,
    tenantMethods,
    event.own_waiver_in_force ?? false,
  );
  const waiverSource = parseRideWaiverSource(ride.waiver_source);
  const stops = parseRideStops(ride.stops);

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
      {stops.length > 0 && (
        <ReadOnlyField label="Stops" htmlFor="ride-view-stops">
          <span className="whitespace-pre-line">
            {stops
              .map((stop) =>
                rideStopText(stop, event.timezone).replaceAll("\n", " · "),
              )
              .join("\n")}
          </span>
        </ReadOnlyField>
      )}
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
      <ReadOnlyField label="Waiver" htmlFor="ride-view-waiver-source">
        {RIDE_WAIVER_SOURCES.find(({ key }) => key === waiverSource)?.label}
      </ReadOnlyField>
      {waiverSource === "company" && (
        <>
          <ReadOnlyField
            label="Company's waiver link"
            htmlFor="ride-view-waiver"
          >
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
        </>
      )}
    </FieldGroup>
  );
}
