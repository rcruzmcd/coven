"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkUser } from "@/lib/auth/current-user";
import { checkPermission } from "@/lib/auth/permissions";
import { checkEventAccess } from "@/lib/auth/event-access";
import {
  PAYMENT_METHODS_INVALID_MESSAGE,
  validatePaymentMethods,
  type PaymentMethod,
} from "@/lib/payment-methods";
import { PARTNER_RIDE_ERRORS, parsePartnerRideForm } from "@/lib/partner-ride";
import {
  partnerRideHref,
  RIDE_BOOKING_ERRORS,
  rideEmailReceipt,
  type RideEmailOutcome,
  type RideRefund,
} from "@/lib/partner-ride-bookings";
import type { RideRequest } from "@/lib/partner-ride-request";
import { rideStopsToJson, type RiderDetails } from "@/lib/ride-riders";
import {
  sendRideConfirmedEmail,
  sendRideDetailsRequest,
  sendRideReminders,
  sendRideRequestEmail,
  sendRideWaiverLinks,
  type RideReminderBatch,
  type RideWaiverLinksSent,
} from "@/lib/notifications/partner-ride-request";
import { RECORD_MESSAGE_ERRORS } from "@/lib/notifications/record-message";
import { getOrgEmailEnabled } from "@/lib/notifications/settings";
import { loadEventRide } from "@/lib/portal/event-ride";
import {
  isRideReminderGroup,
  resolveRideReminders,
  RIDE_REMINDER_ERRORS,
  rideReminderBlocked,
  type RideReminderGroup,
} from "@/lib/ride-reminders";
import {
  actionError,
  fromGuard,
  type ActionFailure,
} from "@/lib/portal/action-result";
import { getRequestOrigin } from "@/lib/request-origin";
import type { CreateEventResult } from "./actions";
import type { RegistrationSettingsResult } from "./registration-settings-actions";

const RIDE_ERRORS: Record<string, string> = PARTNER_RIDE_ERRORS;

/**
 * #2003. An event's partner ride, through save_event_partner_ride(). Gated
 * like every card's settings dialog (#1777): on managing the event itself.
 */
export async function updateEventPartnerRideAction(
  eventId: string,
  formData: FormData,
): Promise<CreateEventResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to update the partner ride.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "events",
    level: "manage",
    eventId,
  });
  if (permissionError) return permissionError;

  const parsed = parsePartnerRideForm(formData);
  if ("error" in parsed) return parsed;
  const ride = parsed.data;

  const { error } = await supabase.rpc("save_event_partner_ride", {
    p_event_id: eventId,
    p_company_name: ride.companyName,
    p_pickup_details: ride.pickupDetails,
    p_return_details: ride.returnDetails,
    p_price_per_seat: ride.pricePerSeat,
    p_seats: ride.seats,
    // The generated type has no nullable arguments; null is "until it starts".
    p_payment_deadline: ride.paymentDeadline as string,
    p_payment_methods: ride.paymentMethods,
    p_waiver_url: ride.waiverUrl,
    p_waiver_instructions: ride.waiverInstructions,
    p_stops: rideStopsToJson(ride.stops),
    p_waiver_source: ride.waiverSource,
  });
  if (error) {
    return {
      error:
        RIDE_ERRORS[error.message] ??
        "Could not save the partner ride. Please try again.",
    };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

/**
 * #2003. How this organization is paid for partner rides, for every event.
 * `events: manage`, like the other settings in the Registration sheet.
 */
export async function updateRidePaymentMethodsAction(
  methods: PaymentMethod[],
): Promise<RegistrationSettingsResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to change registration settings.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkPermission(supabase, "events", "manage");
  if (permissionError) return permissionError;

  const validated = validatePaymentMethods(methods);
  if ("error" in validated) return validated;

  const { error } = await supabase.rpc("set_ride_payment_methods", {
    p_methods: validated.data,
  });
  if (error) {
    return {
      error:
        error.message === "PAYMENT_METHODS_INVALID"
          ? PAYMENT_METHODS_INVALID_MESSAGE
          : "Could not save the payment methods. Please try again.",
    };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

// ---------------------------------------------------------------------------
// The booking list (#2005)
// ---------------------------------------------------------------------------

type BookingResult<T = Record<never, never>> =
  ({ success: true } & T) | ActionFailure;

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * One staff write to the bookings. Gated here and again in the function it
 * calls, on managing the event's Registrations area, as the carpool board is.
 */
async function callRide<T>(
  eventId: string,
  call: (
    supabase: Client,
  ) => PromiseLike<{ data: T | null; error: { message: string } | null }>,
  fallback: string,
): Promise<
  { supabase: Client; userId: string; data: T | null } | ActionFailure
> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(supabase);
  if ("error" in userResult) return fromGuard("unauthenticated", userResult);
  const denied = await checkEventAccess(supabase, {
    table: "event_ride_bookings",
    level: "manage",
    eventId,
  });
  if (denied) return fromGuard("forbidden", denied);

  const { data, error } = await call(supabase);
  if (error) {
    const message = RIDE_BOOKING_ERRORS[error.message];
    return message
      ? actionError("conflict", message)
      : actionError("server_error", fallback);
  }
  return { supabase, userId: userResult.user.id, data };
}

/** Each rider's waiver link, then the registrant's confirmation. */
async function emailConfirmedRide(
  bookingId: string,
  userId: string,
  alreadySent: boolean,
): Promise<{ email: RideEmailOutcome; waivers: RideWaiverLinksSent }> {
  const admin = createSupabaseAdminClient();
  const fallbackOrigin = await getRequestOrigin();
  // First, so the registrant's email knows who has accepted already.
  const waivers = await sendRideWaiverLinks(admin, {
    bookingId,
    fallbackOrigin,
    sentBy: userId,
    onlyUnsent: true,
  });
  const email = alreadySent
    ? "already_sent"
    : await sendRideConfirmedEmail(admin, {
        bookingId,
        sentBy: userId,
        fallbackOrigin,
        resend: false,
      });
  return { email, waivers };
}

/**
 * The payment arrived. The one call that confirms it also emails the company's
 * waiver, or each rider's link to the organization's own (#2015), before answering, so staff are told whether it went. A failed send
 * leaves the payment confirmed.
 */
export async function confirmRidePaymentAction(input: {
  eventId: string;
  bookingId: string;
}): Promise<
  BookingResult<{
    email: RideEmailOutcome | null;
    waivers: RideWaiverLinksSent;
  }>
> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("confirm_ride_booking", { p_booking_id: input.bookingId }),
    "Could not confirm the payment. Please try again.",
  );
  if ("error" in result) return result;

  // Null where somebody else had confirmed it already: their call sent it.
  const confirmed = result.data?.[0];
  const mail = confirmed?.newly_confirmed
    ? await emailConfirmedRide(
        input.bookingId,
        result.userId,
        Boolean(confirmed.instructions_sent_at),
      )
    : { email: null, waivers: { sent: 0, failed: 0 } };

  revalidatePath(partnerRideHref(input.eventId));
  return { success: true, ...mail };
}

export async function undoRideConfirmationAction(input: {
  eventId: string;
  bookingId: string;
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("undo_ride_confirmation", { p_booking_id: input.bookingId }),
    "Could not undo the confirmation. Please try again.",
  );
  if ("error" in result) return result;
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

export async function releaseRideSeatsAction(input: {
  eventId: string;
  bookingId: string;
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("release_ride_booking", { p_booking_id: input.bookingId }),
    "Could not release the seats. Please try again.",
  );
  if ("error" in result) return result;
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

/** #2006. Cancels a ride that was paid for, which leaves its refund due. */
export async function cancelPaidRideAction(input: {
  eventId: string;
  bookingId: string;
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("cancel_paid_ride_booking", {
        p_booking_id: input.bookingId,
      }),
    "Could not cancel the ride. Please try again.",
  );
  if ("error" in result) return result;
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

/** #2006. Record-only: the money goes back outside the system. */
export async function setRideRefundAction(input: {
  eventId: string;
  bookingId: string;
  outcome: RideRefund;
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("set_ride_refund", {
        p_booking_id: input.bookingId,
        p_outcome: input.outcome,
      }),
    "Could not update the refund. Please try again.",
  );
  if ("error" in result) return result;
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

export async function setRiderWaiverAction(input: {
  eventId: string;
  riderId: string;
  done: boolean;
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("set_ride_rider_waiver", {
        p_rider_id: input.riderId,
        p_done: input.done,
      }),
    "Could not update the waiver. Please try again.",
  );
  if ("error" in result) return result;
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

/** #2015. The riders' names, contact details and stops, in seat order. */
export async function updateBookingRidersAction(input: {
  eventId: string;
  bookingId: string;
  riders: RiderDetails[];
}): Promise<BookingResult> {
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("update_ride_booking_riders", {
        p_booking_id: input.bookingId,
        p_riders: input.riders,
      }),
    "Could not save the riders. Please try again.",
  );
  if ("error" in result) return result;
  const fallbackOrigin = await getRequestOrigin();
  after(() =>
    sendRideWaiverLinks(createSupabaseAdminClient(), {
      bookingId: input.bookingId,
      fallbackOrigin,
      sentBy: result.userId,
      onlyUnsent: true,
    }),
  );
  revalidatePath(partnerRideHref(input.eventId));
  return { success: true };
}

/**
 * The waiver email again. On `events: manage` itself, like every other email
 * staff choose to send a registrant: a per-event guest's confirmation sends
 * the first, and no more.
 */
export async function resendRideInstructionsAction(input: {
  eventId: string;
  bookingId: string;
}): Promise<BookingResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(supabase);
  if ("error" in userResult) return fromGuard("unauthenticated", userResult);
  const denied = await checkPermission(supabase, "events", "manage");
  if (denied) return fromGuard("forbidden", denied);

  // Under the caller's session, so another tenant's booking isn't found; the
  // send itself runs on the service role.
  const { data: booking, error } = await supabase
    .from("event_ride_bookings")
    .select("id, status, event:events(partner_ride_enabled)")
    .eq("id", input.bookingId)
    .eq("event_id", input.eventId)
    .maybeSingle<{
      id: string;
      status: string;
      event: { partner_ride_enabled: boolean } | null;
    }>();
  if (error) {
    return actionError(
      "server_error",
      "Could not send the instructions. Please try again.",
    );
  }
  const refusal = !booking
    ? "RIDE_BOOKING_NOT_FOUND"
    : !booking.event?.partner_ride_enabled
      ? "RIDE_NOT_OFFERED"
      : booking.status !== "confirmed"
        ? "RIDE_NOT_CONFIRMED"
        : null;
  if (refusal) return actionError("conflict", RIDE_BOOKING_ERRORS[refusal]);

  const admin = createSupabaseAdminClient();
  const fallbackOrigin = await getRequestOrigin();
  const waivers = await sendRideWaiverLinks(admin, {
    bookingId: input.bookingId,
    fallbackOrigin,
    sentBy: userResult.user.id,
  });
  const outcome = await sendRideConfirmedEmail(admin, {
    bookingId: input.bookingId,
    sentBy: userResult.user.id,
    fallbackOrigin,
    resend: true,
  });
  revalidatePath(partnerRideHref(input.eventId));
  if (waivers.failed > 0) {
    return actionError(
      "server_error",
      "Some riders' waiver links could not be emailed. Please try again.",
    );
  }
  return outcome === "sent" || waivers.sent > 0
    ? { success: true }
    : actionError(
        outcome === "failed" ? "server_error" : "conflict",
        rideEmailReceipt(outcome, "The waiver instructions"),
      );
}

/**
 * Seats for a registrant who asked in person, or who paid before the event had
 * a ride. `email` sends whichever they need next: a link to fill in the riders,
 * the confirmation, or how to pay.
 */
export async function addRideBookingAction(input: {
  eventId: string;
  registrationId: string;
  request: RideRequest;
  /** Holds the seats with the riders blank, for the registrant to fill in. */
  detailsLater?: boolean;
  /** Confirms the payment along with the booking. */
  paid?: boolean;
  email: boolean;
}): Promise<
  BookingResult<{
    email: RideEmailOutcome | null;
    /** Only where the riders' waiver links were due. */
    waivers?: RideWaiverLinksSent;
  }>
> {
  const detailsLater = input.detailsLater === true;
  const paid = input.paid === true;
  const result = await callRide(
    input.eventId,
    (supabase) =>
      supabase.rpc("add_ride_booking", {
        p_event_id: input.eventId,
        p_registration_id: input.registrationId,
        p_seats: input.request.seats,
        // Superseded by p_riders (#2015), and still a required argument.
        p_rider_names: input.request.riders.map((rider) => rider.name),
        p_riders: detailsLater ? undefined : input.request.riders,
        p_payment_method: input.request.paymentMethod,
        p_details_later: detailsLater,
        p_paid: paid,
      }),
    "Could not add the booking. Please try again.",
  );
  if ("error" in result) return result;

  // Resend's rule: an email staff choose to send takes `events: manage`.
  const mayEmail =
    input.email &&
    !(await checkPermission(result.supabase, "events", "manage"));
  const mail =
    mayEmail && result.data
      ? await emailAddedBooking(result.data, result.userId, {
          detailsLater,
          paid,
        })
      : { email: null };

  revalidatePath(partnerRideHref(input.eventId));
  return { success: true, ...mail };
}

async function emailAddedBooking(
  bookingId: string,
  userId: string,
  { detailsLater, paid }: { detailsLater: boolean; paid: boolean },
): Promise<{ email: RideEmailOutcome; waivers?: RideWaiverLinksSent }> {
  // Before "paid": nobody can be sent a waiver until the riders are known.
  if (detailsLater) {
    return {
      email: await sendRideDetailsRequest(createSupabaseAdminClient(), {
        bookingId,
        sentBy: userId,
        fallbackOrigin: await getRequestOrigin(),
      }),
    };
  }
  if (paid) return emailConfirmedRide(bookingId, userId, false);
  return {
    email: await sendRideRequestEmail(createSupabaseAdminClient(), {
      bookingId,
      answersToken: null,
      fallbackOrigin: await getRequestOrigin(),
      staffUserId: userId,
    }),
  };
}

/**
 * #2007. Reminds everybody in one group, on `events: manage` itself like
 * Resend. Who that is comes from the same rule the dialog counted with, never
 * from the browser; claim_ride_reminders() then stamps them before the
 * response, and only the sending is deferred.
 */
export async function sendRideRemindersAction(input: {
  eventId: string;
  batchId: string;
  group: RideReminderGroup;
  includeRecent: boolean;
}): Promise<BookingResult<{ recipients: number }>> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(supabase);
  if ("error" in userResult) return fromGuard("unauthenticated", userResult);
  const denied = await checkPermission(supabase, "events", "manage");
  if (denied) return fromGuard("forbidden", denied);

  if (!isRideReminderGroup(input.group)) {
    return actionError("server_error", RIDE_REMINDER_ERRORS.FAILED);
  }
  const [ride, emailEnabled] = await Promise.all([
    loadEventRide(supabase, input.eventId),
    getOrgEmailEnabled(supabase),
  ]);
  if (!ride) return actionError("server_error", RIDE_REMINDER_ERRORS.FAILED);
  const refusal = emailEnabled
    ? rideReminderBlocked(ride, input.group)
    : RECORD_MESSAGE_ERRORS.EMAIL_OFF;
  if (refusal) return actionError("conflict", refusal);

  const includeRecent = input.includeRecent === true;
  const { recipients } = resolveRideReminders(ride.bookings, input.group, {
    includeRecent,
  });
  if (recipients.length === 0) {
    return actionError("conflict", RIDE_REMINDER_ERRORS.NO_RECIPIENTS);
  }

  const { data, error } = await supabase.rpc("claim_ride_reminders", {
    p_event_id: input.eventId,
    p_booking_ids: recipients.map((booking) => booking.id),
    p_group: input.group,
    p_include_recent: includeRecent,
  });
  if (error) {
    const message =
      error.message === "RIDE_EVENT_OVER"
        ? RIDE_REMINDER_ERRORS.EVENT_OVER
        : RIDE_BOOKING_ERRORS[error.message];
    return message
      ? actionError("conflict", message)
      : actionError("server_error", RIDE_REMINDER_ERRORS.FAILED);
  }
  // Fewer than were asked for when somebody paid, or was reminded, meanwhile.
  const claims = (data ?? []).map((row) => ({
    bookingId: row.booking_id,
    remindedAt: row.reminded_at,
    previouslyRemindedAt: row.previously_reminded_at,
  }));
  if (claims.length === 0) {
    return actionError("conflict", RIDE_REMINDER_ERRORS.NO_RECIPIENTS);
  }

  const batch: RideReminderBatch = {
    group: input.group,
    batchId: input.batchId,
    claims,
    sentBy: userResult.user.id,
    // Read before after(), where there is no request to read it from.
    fallbackOrigin: await getRequestOrigin(),
  };
  const admin = createSupabaseAdminClient();
  after(async () => {
    try {
      await sendRideReminders(admin, batch);
    } catch (sendError) {
      console.error("[partner-ride] the reminders threw", sendError);
    }
  });

  revalidatePath(partnerRideHref(input.eventId));
  return { success: true, recipients: claims.length };
}
