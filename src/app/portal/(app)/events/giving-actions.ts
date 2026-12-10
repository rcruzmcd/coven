"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkPermission } from "@/lib/auth/permissions";
import {
  givingUrlError,
  MAX_GIVING_URL_LENGTH,
  MAX_PROVIDER_LABEL_LENGTH,
} from "@/lib/giving";
import {
  isEventGivingVisibility,
  parseEventGivingGoal,
} from "@/lib/event-giving";
import { publicEventPath } from "@/app/(public)/events/event-path";
import type { CreateEventResult } from "./actions";

const EVENT_GIVING_ERRORS: Record<string, string> = {
  PERMISSION_DENIED:
    "You don't have permission to change this event's giving link.",
  EVENT_NOT_FOUND: "This event no longer exists.",
  GIVING_URL_INVALID:
    "That is not a web address we can use. It has to start with https:// and name a real site.",
  GIVING_URL_TOO_LONG: `The address must be ${MAX_GIVING_URL_LENGTH} characters or fewer.`,
  PROVIDER_LABEL_TOO_LONG: `The provider's name must be ${MAX_PROVIDER_LABEL_LENGTH} characters or fewer.`,
  GIVING_GOAL_INVALID: "Enter the goal as an amount, such as 1500.",
  GIVING_VISIBILITY_INVALID: "Choose where the link is shown.",
};

/**
 * #1952. An event's giving link, label, goal, end date and visibility,
 * through set_event_giving(). Gated on `finance:manage` -- money
 * configuration, set_giving_settings()'s own gate -- not on the event's own
 * manage. Everything here is checked again in the RPC and the column checks;
 * this adds a sentence instead of a raw error. An empty URL clears all five.
 */
export async function updateEventGivingAction(
  eventId: string,
  formData: FormData,
): Promise<CreateEventResult> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "manage");
  if (permissionError) return permissionError;

  const url = String(formData.get("givingUrl") ?? "").trim();
  const providerLabel = String(
    formData.get("givingProviderLabel") ?? "",
  ).trim();
  const endsOn = String(formData.get("givingEndsOn") ?? "").trim();
  const visibility = formData.get("givingVisibility");

  if (url) {
    const urlError = givingUrlError(url);
    if (urlError) return { error: urlError };
  }
  if (providerLabel.length > MAX_PROVIDER_LABEL_LENGTH) {
    return { error: EVENT_GIVING_ERRORS.PROVIDER_LABEL_TOO_LONG };
  }
  const goal = parseEventGivingGoal(String(formData.get("givingGoal") ?? ""));
  if (goal === "invalid")
    return { error: EVENT_GIVING_ERRORS.GIVING_GOAL_INVALID };
  if (endsOn && !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) {
    return { error: "Enter the end date as a date." };
  }
  if (!isEventGivingVisibility(visibility)) {
    return { error: EVENT_GIVING_ERRORS.GIVING_VISIBILITY_INVALID };
  }

  const { error } = await supabase.rpc("set_event_giving", {
    p_event_id: eventId,
    p_url: url,
    p_provider_label: providerLabel,
    // Omitted rather than null: both default to null in the RPC.
    p_goal: goal ?? undefined,
    p_ends_on: endsOn || undefined,
    p_visibility: visibility,
  });
  if (error) {
    return {
      error:
        EVENT_GIVING_ERRORS[error.message] ??
        "Could not save the giving link. Please try again.",
    };
  }

  revalidatePath(`/portal/events/${eventId}`);
  revalidatePath(publicEventPath(eventId));
  return { success: true };
}
