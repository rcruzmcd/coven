"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getClientIp } from "@/lib/get-client-ip";
import { getRequestOrigin } from "@/lib/request-origin";
import { myRegistrationClaimPath } from "@/lib/constituent/paths";
import {
  hashConfirmationToken,
  isConfirmationToken,
} from "@/lib/notifications/notification-email-token";
import {
  sendRideRequestEmail,
  sendRideWaiverLinksAfterEdit,
} from "@/lib/notifications/partner-ride-request";
import {
  PARTNER_RIDE_REQUEST_ERROR_MESSAGES,
  type RideRequest,
} from "@/lib/partner-ride-request";
import type { RiderDetails } from "@/lib/ride-riders";
import { ANSWER_LINK_INVALID } from "@/lib/registration-answer-requests";

/**
 * Whose ride: a signed-in registrant's own registration, or whichever one an
 * emailed answers link opens. The RPCs decide whether either is good.
 */
export type RideTarget =
  { kind: "my"; registrationId: string } | { kind: "link"; token: string };

export type RideActionResult = { error: string } | { success: true };

const ERROR_MESSAGES: Record<string, string> = {
  ...PARTNER_RIDE_REQUEST_ERROR_MESSAGES,
  // The registration form's words for these end in "register without it".
  RIDE_FULL: "There aren't enough seats left on the ride for that many people.",
  RIDE_DEADLINE_PASSED: "The deadline for this ride has passed.",
  RIDE_ALREADY_BOOKED:
    "You already have seats on this ride. Reload the page to see them.",
  RIDE_BOOKING_NOT_FOUND:
    "This ride has already been cancelled. Reload the page to see it.",
  RIDE_CONFIRMED:
    "Your seats are already confirmed, so please contact us to cancel them.",
  RIDE_STARTED: "This ride can't be changed any more.",
  RIDE_STOP_LOCKED:
    "The deadline for changing stops has passed. Please contact us to change yours.",
  RIDE_RIDER_HAS_WAIVER:
    "That rider's waiver is already done, so their name can't be changed here. Please contact us.",
  // One message for somebody else's registration and none at all, as the
  // other /my cards do: telling them apart would be a way to test ids.
  REGISTRATION_NOT_FOUND:
    "We could not find that registration on your account.",
  REGISTRANT_NOT_FOUND: "We could not find that registration.",
  REGISTRANT_CANCELLED: "This registration has been cancelled.",
  LINK_INVALID: ANSWER_LINK_INVALID,
  RATE_LIMITED: "Too many attempts. Please try again in a few minutes.",
};

function failure(code: string): { error: string } {
  return {
    error: ERROR_MESSAGES[code] ?? "Could not save that. Please try again.",
  };
}

function revalidate(target: RideTarget) {
  if (target.kind === "my") {
    revalidatePath(myRegistrationClaimPath(target.registrationId));
  }
  revalidatePath("/portal/events");
}

/** Asks for seats on the ride for somebody already registered (#2004). */
export async function requestRideAction(
  target: RideTarget,
  request: RideRequest,
): Promise<RideActionResult> {
  if (target.kind === "link" && !isConfirmationToken(target.token)) {
    return failure("LINK_INVALID");
  }
  const supabase = await createSupabaseServerClient();
  const seats = {
    p_seats: request.seats,
    // Superseded by p_riders (#2015), and still a required argument.
    p_rider_names: request.riders.map((rider) => rider.name),
    p_riders: request.riders,
    p_payment_method: request.paymentMethod,
  };
  const { data: bookingId, error } =
    target.kind === "my"
      ? await supabase.rpc("request_my_ride", {
          p_registration_id: target.registrationId,
          ...seats,
        })
      : await supabase.rpc("request_ride_by_token", {
          p_token_hash: hashConfirmationToken(target.token),
          ...seats,
          p_ip_address: await getClientIp(),
        });
  if (error) return failure(error.message);
  revalidate(target);

  // How to pay, by email as well as on the card. After the response (#742):
  // the seats are already held.
  const fallbackOrigin = await getRequestOrigin();
  after(() =>
    sendRideRequestEmail(createSupabaseAdminClient(), {
      bookingId: String(bookingId),
      // The link they are on, or their own page: never a new link, which
      // would kill the one they have open.
      answersToken: target.kind === "link" ? target.token : null,
      fallbackOrigin,
    }),
  );
  return { success: true };
}

/** "I've paid" (#2004): a claim, which staff check. */
export async function reportRidePaymentAction(
  target: RideTarget,
): Promise<RideActionResult> {
  if (target.kind === "link" && !isConfirmationToken(target.token)) {
    return failure("LINK_INVALID");
  }
  const supabase = await createSupabaseServerClient();
  const { error } =
    target.kind === "my"
      ? await supabase.rpc("report_my_ride_payment", {
          p_registration_id: target.registrationId,
        })
      : await supabase.rpc("report_ride_payment_by_token", {
          p_token_hash: hashConfirmationToken(target.token),
          p_ip_address: await getClientIp(),
        });
  if (error) return failure(error.message);
  revalidate(target);
  return { success: true };
}

/** Completes or corrects the riders' details and stops (#2015). */
export async function updateRideRidersAction(
  target: RideTarget,
  riders: RiderDetails[],
): Promise<RideActionResult> {
  if (target.kind === "link" && !isConfirmationToken(target.token)) {
    return failure("LINK_INVALID");
  }
  const supabase = await createSupabaseServerClient();
  const { error } =
    target.kind === "my"
      ? await supabase.rpc("update_my_ride_riders", {
          p_registration_id: target.registrationId,
          p_riders: riders,
        })
      : await supabase.rpc("update_ride_riders_by_token", {
          p_token_hash: hashConfirmationToken(target.token),
          p_riders: riders,
          p_ip_address: await getClientIp(),
        });
  if (error) return failure(error.message);
  revalidate(target);
  // A new name or address on a confirmed ride needs a waiver link of its own.
  const fallbackOrigin = await getRequestOrigin();
  after(() =>
    sendRideWaiverLinksAfterEdit(
      createSupabaseAdminClient(),
      target.kind === "my"
        ? { registrationId: target.registrationId }
        : { answersTokenHash: hashConfirmationToken(target.token) },
      fallbackOrigin,
    ),
  );
  return { success: true };
}

/** Gives up the seats, and only them (#2004). Refused once confirmed. */
export async function cancelRideAction(
  target: RideTarget,
): Promise<RideActionResult> {
  if (target.kind === "link" && !isConfirmationToken(target.token)) {
    return failure("LINK_INVALID");
  }
  const supabase = await createSupabaseServerClient();
  const { error } =
    target.kind === "my"
      ? await supabase.rpc("cancel_my_ride", {
          p_registration_id: target.registrationId,
        })
      : await supabase.rpc("cancel_ride_by_token", {
          p_token_hash: hashConfirmationToken(target.token),
          p_ip_address: await getClientIp(),
        });
  if (error) return failure(error.message);
  revalidate(target);
  return { success: true };
}
