import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  publicEventAnswersPath,
  publicEventRideWaiverPath,
} from "@/app/(public)/events/event-path";
import { mintConfirmationToken } from "@/lib/notifications/notification-email-token";
import { myRegistrationClaimPath } from "@/lib/constituent/paths";
import { tenantMailContext } from "@/lib/email/identity";
import { deliverEmail } from "@/lib/notifications/deliver";
import { recordOutboundMessage } from "@/lib/notifications/outbound-messages";
import {
  renderRideConfirmedEmail,
  renderRideReminderEmail,
  renderRideRequestEmail,
  renderRideWaiverEmail,
  type RideEmailSection,
} from "@/lib/notifications/partner-ride-email";
import { issueReminderAnswersLink } from "@/lib/notifications/registration-answer-self-links";
import { isOrgEmailEnabled } from "@/lib/notifications/settings";
import { loadSiteParagraphs } from "@/lib/notifications/site-paragraphs";
import type { RenderedEmail } from "@/lib/notifications/rendered-email";
import {
  EVENT_REGISTRATION_RECORD_TYPE,
  PARTNER_RIDE_CONFIRMED_KIND,
  PARTNER_RIDE_REMINDER_KIND,
  PARTNER_RIDE_REQUEST_KIND,
  PARTNER_RIDE_WAIVER_KIND,
  resendDedupeSuffix,
} from "@/lib/outbound-messages";
import { ANNOUNCEMENT_SEND_INTERVAL_MS } from "@/lib/event-announcements";
import type { RideEmailOutcome } from "@/lib/partner-ride-bookings";
import type { RideReminderGroup } from "@/lib/ride-reminders";
import {
  PARTNER_RIDE_NOTICE_KEY,
  toRideBooking,
  type RideBooking,
} from "@/lib/partner-ride-request";
import { riderIsIncomplete } from "@/lib/ride-riders";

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
  ride: Pick<
    RideMail,
    "tenantId" | "registrationId" | "personId" | "to" | "mail"
  >,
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
      await stampSend(admin, input.bookingId, "instructions_sent_at");
    }
    return outcome;
  } catch (error) {
    console.error("[partner-ride] the send threw", error);
    return "failed";
  }
}

async function stampSend(
  admin: SupabaseClient,
  bookingId: string,
  column: "instructions_sent_at" | "last_reminded_at",
): Promise<void> {
  const { error } = await admin
    .from("event_ride_bookings")
    .update({ [column]: new Date().toISOString() })
    .eq("id", bookingId);
  if (error) {
    // The row offers the email again although it went; no worse than that.
    console.error("[partner-ride] could not stamp a send", error);
  }
}

export type RideWaiverLinksSent = { sent: number; failed: number };

/**
 * Emails each rider still to accept the organization's waiver their own link
 * (#2015). Does nothing for a ride with another waiver, before the payment is
 * confirmed, or once everybody has accepted: ride_waiver_recipients() decides.
 * Never throws; the booking stands whatever became of the email.
 */
export async function sendRideWaiverLinks(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    fallbackOrigin: string;
    /** The staffer's auth.users id, or null when a registrant's change did it. */
    sentBy: string | null;
    /** Only riders with no link out, after a name or address changed. */
    onlyUnsent?: boolean;
  },
): Promise<RideWaiverLinksSent> {
  const summary = { sent: 0, failed: 0 };
  try {
    const { data: booking } = await admin
      .from("event_ride_bookings")
      .select(
        "tenant_id, event_id, registration_id, event:events(name, minimum_age, ride:event_partner_rides(company_name))",
      )
      .eq("id", input.bookingId)
      .maybeSingle<{
        tenant_id: string;
        event_id: string;
        registration_id: string;
        event: {
          name: string;
          minimum_age: number | null;
          ride: { company_name: string } | null;
        } | null;
      }>();
    if (!booking?.event?.ride) return summary;
    if (!(await isOrgEmailEnabled(admin, booking.tenant_id))) return summary;

    const { data, error } = await admin.rpc("ride_waiver_recipients", {
      p_booking_id: input.bookingId,
    });
    if (error) throw error;
    const riders = (
      (data ?? []) as {
        rider_id: string;
        name: string;
        email: string;
        link_sent_at: string | null;
      }[]
    ).filter((rider) => !input.onlyUnsent || rider.link_sent_at === null);
    if (riders.length === 0) return summary;

    const mail = await tenantMailContext(admin, booking.tenant_id, {
      fallbackOrigin: input.fallbackOrigin,
    });
    for (const [index, rider] of riders.entries()) {
      if (index > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, ANNOUNCEMENT_SEND_INTERVAL_MS),
        );
      }
      const { token, hash } = mintConfirmationToken();
      const issued = await admin.rpc("issue_ride_waiver_link", {
        p_rider_id: rider.rider_id,
        p_token_hash: hash,
      });
      if (issued.error) {
        summary.failed += 1;
        continue;
      }
      // Accepted since the list was read.
      if (issued.data !== true) continue;

      const email = renderRideWaiverEmail({
        riderName: rider.name,
        eventName: booking.event.name,
        companyName: booking.event.ride.company_name,
        orgName: mail.displayName,
        minorsAllowed: (booking.event.minimum_age ?? 0) < 18,
        url: `${mail.origin.replace(/\/+$/, "")}${publicEventRideWaiverPath(booking.event_id, token)}`,
        siteUrl: mail.origin,
        branding: mail.branding,
      });
      const outcome = await deliverRideMail(
        admin,
        {
          tenantId: booking.tenant_id,
          registrationId: booking.registration_id,
          // The rider may be nobody the organization has a record of.
          personId: null,
          to: rider.email,
          mail,
        },
        {
          kind: PARTNER_RIDE_WAIVER_KIND,
          // Every link is a new one, so every send is its own.
          dedupeKey: `${PARTNER_RIDE_WAIVER_KIND}:${rider.rider_id}:${crypto.randomUUID()}`,
          email,
          sentBy: input.sentBy,
        },
      );
      if (outcome !== "sent") {
        summary.failed += 1;
        continue;
      }
      summary.sent += 1;
      const { error: stampError } = await admin
        .from("event_ride_booking_riders")
        .update({ waiver_link_sent_at: new Date().toISOString() })
        .eq("id", rider.rider_id)
        // Unless the rider was changed while this was going out.
        .eq("waiver_token_hash", hash);
      if (stampError) {
        console.error("[partner-ride] could not stamp a link", stampError);
      }
    }
  } catch (error) {
    console.error("[partner-ride] the waiver links threw", error);
    summary.failed += 1;
  }
  return summary;
}

/** sendRideWaiverLinks() after a registrant changed their riders (#2015). */
export async function sendRideWaiverLinksAfterEdit(
  admin: SupabaseClient,
  target: { registrationId: string } | { answersTokenHash: string },
  fallbackOrigin: string,
): Promise<void> {
  let registrationId: string | undefined;
  if ("registrationId" in target) {
    registrationId = target.registrationId;
  } else {
    const { data } = await admin
      .from("event_registration_answer_requests")
      .select("registration_id")
      .eq("token_hash", target.answersTokenHash)
      .maybeSingle<{ registration_id: string }>();
    registrationId = data?.registration_id;
  }
  if (!registrationId) return;
  const { data: booking } = await admin
    .from("event_ride_bookings")
    .select("id")
    .eq("registration_id", registrationId)
    .eq("status", "confirmed")
    .maybeSingle<{ id: string }>();
  if (!booking) return;
  await sendRideWaiverLinks(admin, {
    bookingId: booking.id,
    fallbackOrigin,
    sentBy: null,
    onlyUnsent: true,
  });
}

/** One booking claim_ride_reminders() stamped. */
export type RideReminderClaim = {
  bookingId: string;
  remindedAt: string;
  /** The stamp it replaced, put back when nothing is sent. */
  previouslyRemindedAt: string | null;
};

export type RideReminderBatch = {
  group: RideReminderGroup;
  /** Half of each recipient's dedupe key, so a repeated press sends nothing. */
  batchId: string;
  claims: readonly RideReminderClaim[];
  /** The staffer's auth.users id. */
  sentBy: string;
  fallbackOrigin: string;
};

/**
 * Staff's payment and waiver reminders (#2007), after the action has claimed
 * the bookings. A spaced loop like sendRegistrationAnswersRequests(), run after
 * the response, so nothing here throws. Each booking is read again just before
 * its email: somebody who pays while the batch is going out isn't chased.
 */
export async function sendRideReminders(
  admin: SupabaseClient,
  batch: RideReminderBatch,
): Promise<{ sent: number; skipped: number; failed: number }> {
  const summary = { sent: 0, skipped: 0, failed: 0 };
  for (const [index, claim] of batch.claims.entries()) {
    if (index > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, ANNOUNCEMENT_SEND_INTERVAL_MS),
      );
    }
    const outcome = await sendRideReminder(admin, batch, claim.bookingId);
    if (outcome === "sent") summary.sent += 1;
    else if (outcome === "failed") summary.failed += 1;
    else summary.skipped += 1;
    // "already_sent" means this very reminder went, so its stamp is right.
    if (outcome !== "sent" && outcome !== "already_sent") {
      await releaseClaim(admin, claim);
    }
  }
  return summary;
}

/** Whether a booking still needs what its group is being reminded about. */
function isReminderDue(booking: RideBooking, group: RideReminderGroup) {
  switch (group) {
    case "payment":
      return booking.status === "requested";
    case "waiver":
      return (
        booking.status === "confirmed" &&
        booking.riders.some((rider) => !rider.waiverCompleted)
      );
    case "details":
      return (
        !booking.started &&
        booking.riders.some((rider) => riderIsIncomplete(rider, booking.stops))
      );
  }
}

/**
 * Asks a registrant for the details of seats staff just added without them: the
 * details reminder, sent the first time. It stands in for the confirmation on a
 * ride already paid for. Never throws, like the sends above.
 */
export async function sendRideDetailsRequest(
  admin: SupabaseClient,
  input: { bookingId: string; sentBy: string; fallbackOrigin: string },
): Promise<RideEmailOutcome> {
  const outcome = await sendRideReminder(
    admin,
    {
      group: "details",
      batchId: input.bookingId,
      sentBy: input.sentBy,
      fallbackOrigin: input.fallbackOrigin,
    },
    input.bookingId,
  );
  if (outcome === "sent") {
    await stampSend(admin, input.bookingId, "last_reminded_at");
  }
  return outcome === "not_due" ? "failed" : outcome;
}

async function sendRideReminder(
  admin: SupabaseClient,
  batch: Omit<RideReminderBatch, "claims">,
  bookingId: string,
): Promise<RideEmailOutcome | "not_due"> {
  try {
    const ride = await loadRideMail(admin, {
      bookingId,
      fallbackOrigin: batch.fallbackOrigin,
    });
    if (typeof ride === "string") return ride;
    const { booking } = ride.section;
    if (!isReminderDue(booking, batch.group)) return "not_due";

    // #2015. Each rider's own link first: the registrant is told it has gone.
    if (batch.group === "waiver" && booking.waiverSource === "organization") {
      await sendRideWaiverLinks(admin, {
        bookingId,
        fallbackOrigin: batch.fallbackOrigin,
        sentBy: batch.sentBy,
      });
    }

    const link = await issueReminderAnswersLink(admin, ride.registrationId);
    // Nothing to fill the details in with.
    if (!link && batch.group === "details") return "failed";
    const outcome = await deliverRideMail(admin, ride, {
      kind: PARTNER_RIDE_REMINDER_KIND,
      dedupeKey: `${PARTNER_RIDE_REMINDER_KIND}:${ride.registrationId}:${batch.batchId}`,
      email: renderRideReminderEmail({
        group: batch.group,
        firstName: ride.firstName,
        eventName: ride.eventName,
        section: ride.section,
        url: link
          ? `${ride.mail.origin.replace(/\/+$/, "")}${publicEventAnswersPath(ride.eventId, link.token)}`
          : null,
        siteUrl: ride.mail.origin,
        branding: ride.mail.branding,
      }),
      sentBy: batch.sentBy,
    });
    // On a paid ride it says all the confirmation does.
    if (
      outcome === "sent" &&
      batch.group === "details" &&
      booking.status === "confirmed"
    ) {
      await stampSend(admin, bookingId, "instructions_sent_at");
    }
    return outcome;
  } catch (error) {
    console.error("[partner-ride] a reminder threw", error);
    return "failed";
  }
}

/** Only while the stamp is still this send's: a later one is not ours to undo. */
async function releaseClaim(
  admin: SupabaseClient,
  claim: RideReminderClaim,
): Promise<void> {
  const { error } = await admin
    .from("event_ride_bookings")
    .update({ last_reminded_at: claim.previouslyRemindedAt })
    .eq("id", claim.bookingId)
    .eq("last_reminded_at", claim.remindedAt);
  if (error) {
    console.error("[partner-ride] could not release a reminder", error);
  }
}
