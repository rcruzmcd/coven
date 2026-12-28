"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkUser } from "@/lib/auth/current-user";
import { checkPermission } from "@/lib/auth/permissions";
import { checkEventAccess } from "@/lib/auth/event-access";
import {
  PAYMENT_METHODS_INVALID_MESSAGE,
  validatePaymentMethods,
  type PaymentMethod,
} from "@/lib/payment-methods";
import { PARTNER_RIDE_ERRORS, parsePartnerRideForm } from "@/lib/partner-ride";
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
