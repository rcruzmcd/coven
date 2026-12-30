import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getCurrentUserPermissions,
  hasPermission,
} from "@/lib/auth/permissions";
import { getMyEventGrant, reachesEventArea } from "@/lib/auth/event-access";
import { getOrgEmailEnabled } from "@/lib/notifications/settings";
import { loadEventRide } from "@/lib/portal/event-ride";
import { eventHasEnded } from "@/lib/time";
import { PortalBreadcrumbs } from "@/components/portal/breadcrumbs";
import { Card, CardContent } from "@/components/ui/card";
import { RideBookings } from "./ride-bookings";
import type { RideCandidate } from "./add-ride-booking-dialog";

export const metadata: Metadata = { title: "Partner ride" };

/**
 * The event's partner ride bookings (#2005): who asked for seats, who has paid
 * and who still owes the company a waiver.
 *
 * Read at `events: view`, as the carpool board is: RLS hides an event this
 * reader may not see, which is the 404 below. The changes are offered at
 * `events: manage` and gated again in every action and function they call.
 */
export default async function EventPartnerRidePage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  const supabase = await createSupabaseServerClient();
  const [permissions, grant] = await Promise.all([
    getCurrentUserPermissions(supabase),
    getMyEventGrant(supabase, eventId),
  ]);
  // A guest's grant reaches this page through its Registrations area (#1688).
  if (!reachesEventArea(permissions, grant, "registrations", "view")) {
    notFound();
  }
  const canManage = reachesEventArea(
    permissions,
    grant,
    "registrations",
    "manage",
  );

  const [{ data: event, error }, ride, registrations, emailEnabled] =
    await Promise.all([
      supabase
        .from("events")
        .select(
          "id, name, status, starts_at, ends_at, timezone, partner_ride_enabled",
        )
        .eq("id", eventId)
        .maybeSingle(),
      loadEventRide(supabase, eventId),
      // Who "Add a booking" can choose from.
      canManage
        ? supabase
            .from("event_registrations")
            .select("id, name, party_size, email, phone")
            .eq("event_id", eventId)
            .is("cancelled_at", null)
            .eq("is_test", false)
            .order("name", { ascending: true })
        : null,
      canManage ? getOrgEmailEnabled(supabase) : false,
    ]);

  if (error || (event?.partner_ride_enabled && registrations?.error)) {
    return (
      <Card>
        <CardContent className="app-muted text-sm">
          Could not load this event. Please try again.
        </CardContent>
      </Card>
    );
  }
  if (!event) notFound();

  const eventHref = `/portal/events/${encodeURIComponent(event.id)}`;
  const breadcrumbs = (
    <PortalBreadcrumbs
      current="Partner ride"
      parents={[{ label: event.name, href: `${eventHref}?tab=partner-ride` }]}
    />
  );

  if (!ride) {
    return (
      <>
        {breadcrumbs}
        <h1 className="brand-display mb-5 text-3xl font-semibold tracking-brand sm:text-4xl">
          Partner ride
        </h1>
        <Card>
          <CardContent className="app-muted text-sm">
            {event.partner_ride_enabled ? (
              <>
                No ride to show.{" "}
                <Link
                  href={`${eventHref}?tab=partner-ride`}
                  className="underline"
                >
                  Check the ride&apos;s settings on the event.
                </Link>
              </>
            ) : (
              <>
                This event doesn&apos;t offer a partner ride.{" "}
                {canManage && (
                  <Link
                    href={`${eventHref}?tab=registration`}
                    className="underline"
                  >
                    Turn on Offer a partner ride under Registration.
                  </Link>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </>
    );
  }

  const booked = new Set(
    ride.bookings
      .filter((booking) => booking.status !== "cancelled")
      .map((booking) => booking.registrationId),
  );
  const candidates = (registrations?.data ?? [])
    .filter((row) => !booked.has(row.id))
    .map((row): RideCandidate => ({
      registrationId: row.id,
      name: row.name ?? "Registrant",
      partySize: row.party_size,
      hasEmail: Boolean(row.email?.trim()),
      email: row.email ?? "",
      phone: row.phone ?? "",
    }));

  return (
    <>
      {breadcrumbs}
      <RideBookings
        eventId={event.id}
        eventName={event.name}
        startsAt={event.starts_at}
        timezone={event.timezone}
        ride={ride}
        candidates={candidates}
        canManage={canManage}
        // Emails staff choose to send take the role itself, not a grant.
        canEmail={hasPermission(permissions, "events", "manage")}
        emailEnabled={emailEnabled}
        eventOver={event.status === "cancelled" || eventHasEnded(event)}
      />
    </>
  );
}
