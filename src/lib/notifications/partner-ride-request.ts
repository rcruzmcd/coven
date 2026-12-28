import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEventAnswersPath } from "@/app/(public)/events/event-path";
import { myRegistrationClaimPath } from "@/lib/constituent/paths";
import { tenantMailContext } from "@/lib/email/identity";
import {
  deliverEmail,
  type DeliveryOutcome,
} from "@/lib/notifications/deliver";
import {
  renderRideRequestEmail,
  type RideEmailSection,
} from "@/lib/notifications/partner-ride-email";
import { isOrgEmailEnabled } from "@/lib/notifications/settings";
import { loadSiteParagraphs } from "@/lib/notifications/site-paragraphs";
import { PARTNER_RIDE_REQUEST_KIND } from "@/lib/outbound-messages";
import {
  PARTNER_RIDE_NOTICE_KEY,
  toRideBooking,
} from "@/lib/partner-ride-request";

/**
 * A registration's live ride, ready to go in an email, or null without one. A
 * failed read is null too: it costs the message its ride, never the message.
 */
export async function loadRideEmailSection(
  admin: SupabaseClient,
  input: {
    tenantId: string;
    registrationId: string;
    orgName: string;
    timeZone: string;
    besideCarpool: boolean;
  },
): Promise<RideEmailSection | null> {
  const { data, error } = await admin.rpc("ride_booking_card", {
    p_registration_id: input.registrationId,
  });
  if (error) {
    console.error("[partner-ride] could not read the booking", error);
    return null;
  }
  const booking = toRideBooking(data);
  if (!booking || booking.status === "cancelled") return null;
  return {
    booking,
    orgName: input.orgName,
    timeZone: input.timeZone,
    besideCarpool: input.besideCarpool,
    notice: await loadSiteParagraphs(
      admin,
      input.tenantId,
      PARTNER_RIDE_NOTICE_KEY,
    ),
  };
}

/**
 * How to pay for seats asked for after registering (#2004). Seats asked for
 * while registering are in the confirmation instead.
 */
export async function sendRideRequestEmail(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    /** The live answers link it was asked from; null for `/my`. */
    answersToken: string | null;
    fallbackOrigin: string;
  },
): Promise<DeliveryOutcome> {
  try {
    const { data: booking, error } = await admin
      .from("event_ride_bookings")
      .select("tenant_id, event_id, registration_id")
      .eq("id", input.bookingId)
      .maybeSingle<{
        tenant_id: string;
        event_id: string;
        registration_id: string;
      }>();
    if (error || !booking) return "failed";
    const tenantId = booking.tenant_id;
    if (!(await isOrgEmailEnabled(admin, tenantId))) return "skipped";

    const [registration, event, mail] = await Promise.all([
      admin
        .from("event_registrations")
        .select("name, email, person_id, is_test")
        .eq("id", booking.registration_id)
        .eq("tenant_id", tenantId)
        .maybeSingle<{
          name: string | null;
          email: string | null;
          person_id: string | null;
          is_test: boolean;
        }>(),
      admin
        .from("events")
        .select("name, timezone")
        .eq("id", booking.event_id)
        .eq("tenant_id", tenantId)
        .maybeSingle<{ name: string; timezone: string }>(),
      tenantMailContext(admin, tenantId, {
        fallbackOrigin: input.fallbackOrigin,
      }),
    ]);
    if (!registration.data || !event.data) return "failed";
    const to = registration.data.email?.trim();
    // #1764. A test registration's address was made up by the tester.
    if (!to || registration.data.is_test) return "skipped";

    const section = await loadRideEmailSection(admin, {
      tenantId,
      registrationId: booking.registration_id,
      orgName: mail.displayName,
      timeZone: event.data.timezone,
      // No carpool notice in this email to be told apart from.
      besideCarpool: false,
    });
    if (!section) return "skipped";

    const { name: eventName } = event.data;
    const firstName = registration.data.name?.trim().split(/\s+/)[0] ?? "";
    const path = input.answersToken
      ? publicEventAnswersPath(booking.event_id, input.answersToken)
      : myRegistrationClaimPath(booking.registration_id);
    return await deliverEmail(admin, {
      tenantId,
      personId: registration.data.person_id,
      identity: mail.identity,
      kind: PARTNER_RIDE_REQUEST_KIND,
      // One per booking: asking again after cancelling is a new one.
      dedupeKey: `${PARTNER_RIDE_REQUEST_KIND}:${booking.registration_id}:${input.bookingId}`,
      to,
      render: () =>
        renderRideRequestEmail({
          firstName,
          eventName,
          section,
          url: `${mail.origin.replace(/\/+$/, "")}${path}`,
          siteUrl: mail.origin,
          branding: mail.branding,
        }),
      logPrefix: "[partner-ride]",
    });
  } catch (error) {
    console.error("[partner-ride] the send threw", error);
    return "failed";
  }
}
