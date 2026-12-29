import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEventAnswersPath } from "@/app/(public)/events/event-path";
import { myRegistrationClaimPath } from "@/lib/constituent/paths";
import { tenantMailContext } from "@/lib/email/identity";
import { deliverEmail } from "@/lib/notifications/deliver";
import { recordOutboundMessage } from "@/lib/notifications/outbound-messages";
import {
  renderRideConfirmedEmail,
  renderRideRequestEmail,
  type RideEmailSection,
} from "@/lib/notifications/partner-ride-email";
import { isOrgEmailEnabled } from "@/lib/notifications/settings";
import { loadSiteParagraphs } from "@/lib/notifications/site-paragraphs";
import type { RenderedEmail } from "@/lib/notifications/rendered-email";
import {
  EVENT_REGISTRATION_RECORD_TYPE,
  PARTNER_RIDE_CONFIRMED_KIND,
  PARTNER_RIDE_REQUEST_KIND,
  resendDedupeSuffix,
} from "@/lib/outbound-messages";
import type { RideEmailOutcome } from "@/lib/partner-ride-bookings";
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

type RideMail = {
  tenantId: string;
  eventId: string;
  registrationId: string;
  personId: string | null;
  to: string;
  firstName: string;
  eventName: string;
  section: RideEmailSection;
  mail: Awaited<ReturnType<typeof tenantMailContext>>;
};

/** Everything an email about one booking needs, or why it can't be sent. */
async function loadRideMail(
  admin: SupabaseClient,
  input: { bookingId: string; fallbackOrigin: string },
): Promise<RideMail | Exclude<RideEmailOutcome, "sent" | "already_sent">> {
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
  if (!(await isOrgEmailEnabled(admin, tenantId))) return "email_off";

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
  if (!to || registration.data.is_test) return "no_address";

  const section = await loadRideEmailSection(admin, {
    tenantId,
    registrationId: booking.registration_id,
    orgName: mail.displayName,
    timeZone: event.data.timezone,
    // No carpool notice in these emails to be told apart from.
    besideCarpool: false,
  });
  if (!section) return "failed";

  return {
    tenantId,
    eventId: booking.event_id,
    registrationId: booking.registration_id,
    personId: registration.data.person_id,
    to,
    firstName: registration.data.name?.trim().split(/\s+/)[0] ?? "",
    eventName: event.data.name,
    section,
    mail,
  };
}

/**
 * Sends one, and where a staff member caused it, adds it to the registrant's
 * message history. The history keeps no body: the organization wrote this one,
 * and the waiver link shouldn't be stored where a release can't retract it.
 */
async function deliverRideMail(
  admin: SupabaseClient,
  ride: RideMail,
  message: {
    kind: string;
    dedupeKey: string;
    email: RenderedEmail;
    sentBy: string | null;
  },
): Promise<RideEmailOutcome> {
  const { kind, dedupeKey, email, sentBy } = message;
  const outcome = await deliverEmail(admin, {
    tenantId: ride.tenantId,
    personId: ride.personId,
    identity: ride.mail.identity,
    kind,
    dedupeKey,
    to: ride.to,
    render: () => email,
    logPrefix: "[partner-ride]",
  });
  if (outcome === "skipped") return "already_sent";
  if (sentBy) {
    await recordOutboundMessage(admin, {
      messageId: crypto.randomUUID(),
      tenantId: ride.tenantId,
      personId: ride.personId,
      toEmail: ride.to,
      module: "events",
      recordType: EVENT_REGISTRATION_RECORD_TYPE,
      recordId: ride.registrationId,
      subject: email.subject,
      body: "",
      kind,
      dedupeKey,
      status: outcome,
      sentBy,
    });
  }
  return outcome;
}

/**
 * How to pay for seats asked for after registering (#2004), or added by staff
 * (#2005). Seats asked for while registering are in the confirmation instead.
 */
export async function sendRideRequestEmail(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    /** The live answers link it was asked from; null for `/my`. */
    answersToken: string | null;
    fallbackOrigin: string;
    /**
     * The staffer who added the seats. Their registrant gets no link: a new
     * one would kill the one they hold, and `/my` may be off.
     */
    staffUserId?: string;
  },
): Promise<RideEmailOutcome> {
  try {
    const ride = await loadRideMail(admin, input);
    if (typeof ride === "string") return ride;

    const { mail } = ride;
    const path = input.answersToken
      ? publicEventAnswersPath(ride.eventId, input.answersToken)
      : myRegistrationClaimPath(ride.registrationId);
    return await deliverRideMail(admin, ride, {
      kind: PARTNER_RIDE_REQUEST_KIND,
      // One per booking: asking again after cancelling is a new one.
      dedupeKey: `${PARTNER_RIDE_REQUEST_KIND}:${ride.registrationId}:${input.bookingId}`,
      email: renderRideRequestEmail({
        firstName: ride.firstName,
        eventName: ride.eventName,
        section: ride.section,
        url: input.staffUserId
          ? null
          : `${mail.origin.replace(/\/+$/, "")}${path}`,
        siteUrl: mail.origin,
        branding: mail.branding,
      }),
      sentBy: input.staffUserId ?? null,
    });
  } catch (error) {
    console.error("[partner-ride] the send threw", error);
    return "failed";
  }
}

/**
 * The company's waiver link and instructions, once staff confirm the payment
 * (#2005), or again by Resend. Never throws: the payment is already confirmed,
 * and what became of the email is the caller's to say.
 */
export async function sendRideConfirmedEmail(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    /** The staffer's auth.users id. */
    sentBy: string;
    fallbackOrigin: string;
    resend: boolean;
  },
): Promise<RideEmailOutcome> {
  try {
    const ride = await loadRideMail(admin, input);
    if (typeof ride === "string") return ride;
    // Undone since: its waiver isn't this registrant's to have.
    if (ride.section.booking.status !== "confirmed") return "failed";

    const key = `${PARTNER_RIDE_CONFIRMED_KIND}:${input.bookingId}`;
    const outcome = await deliverRideMail(admin, ride, {
      kind: PARTNER_RIDE_CONFIRMED_KIND,
      // A first send after a failed one (confirm, undo, confirm) is a new
      // attempt; confirm_ride_booking() is what keeps it to one.
      dedupeKey: `${key}:${input.resend ? resendDedupeSuffix() : crypto.randomUUID()}`,
      email: renderRideConfirmedEmail({
        firstName: ride.firstName,
        eventName: ride.eventName,
        section: ride.section,
        siteUrl: ride.mail.origin,
        branding: ride.mail.branding,
      }),
      sentBy: input.sentBy,
    });

    if (outcome === "sent") {
      const { error } = await admin
        .from("event_ride_bookings")
        .update({ instructions_sent_at: new Date().toISOString() })
        .eq("id", input.bookingId);
      if (error) {
        // The row offers Resend although the email went; no worse than that.
        console.error("[partner-ride] could not stamp a send", error);
      }
    }
    return outcome;
  } catch (error) {
    console.error("[partner-ride] the send threw", error);
    return "failed";
  }
}
