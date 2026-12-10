"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseDonationForm } from "./donation-form";
import {
  checkPermission,
  getCurrentUserPermissions,
  hasPermission,
} from "@/lib/auth/permissions";
import { DONATION_COLUMNS, type MonetaryDonationRow } from "./donations-shared";
import {
  AMOUNT_PARAM_PATTERN,
  givingUrlError,
  isGivingMode,
  MAX_GIVING_URL_LENGTH,
  MAX_PROVIDER_LABEL_LENGTH,
  MAX_SUGGESTED_AMOUNT,
  MAX_SUGGESTED_AMOUNTS,
  parseSuggestedAmounts,
  type GivingMode,
} from "@/lib/giving";

export type DonationActionResult = { error: string } | { success: true };

export type EventMonetaryDonationRow = MonetaryDonationRow & {
  /** Set when the gift is a sponsorship's cash mirror (sponsor sync). */
  event_sponsors: { id: string }[];
};

export type EventMonetaryDonations = {
  rows: EventMonetaryDonationRow[];
  /** Finance > Donations is the ledger, which takes `finance:manage`. */
  canOpenLedger: boolean;
  /**
   * The event's giving goal and end date (#1955), for raised vs. goal on the
   * card. Null fields when the event has none.
   */
  giving: { goal: number | null; endsOn: string | null };
};

/**
 * An event's cash donations, for the event page's Cash donations card
 * (#1577). Behind `finance:view`, the table's own select policy -- the card
 * is a read of the rows, and Finance > Donations, where they are edited,
 * takes `finance:manage`.
 */
export async function listEventMonetaryDonationsAction(
  eventId: string,
): Promise<{ data: EventMonetaryDonations } | { error: string }> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "view");
  if (permissionError) return permissionError;

  const [{ data, error }, { data: event }] = await Promise.all([
    supabase
      .from("monetary_donations")
      .select(`${DONATION_COLUMNS}, event_sponsors(id)`)
      .eq("event_id", eventId)
      .order("received_date", { ascending: false })
      .order("id", { ascending: true }),
    supabase
      .from("events")
      .select("giving_goal, giving_ends_on")
      .eq("id", eventId)
      .maybeSingle(),
  ]);

  if (error) {
    return {
      error: "Could not load this event's donations. Please try again.",
    };
  }
  const permissions = await getCurrentUserPermissions(supabase);
  return {
    data: {
      rows: (data ?? []) as unknown as EventMonetaryDonationRow[],
      canOpenLedger: hasPermission(permissions, "finance", "manage"),
      // A goal is context, not the card's data: an unreadable event row
      // leaves the gifts listed without one rather than failing the card.
      giving: {
        goal: event?.giving_goal == null ? null : Number(event.giving_goal),
        endsOn: event?.giving_ends_on ?? null,
      },
    },
  };
}

function revalidateDonationPaths() {
  revalidatePath("/portal/finance/donations");
  revalidatePath("/portal/finance/reports");
}

export async function createDonationAction(
  formData: FormData,
): Promise<DonationActionResult> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "manage");
  if (permissionError) return permissionError;

  const parsed = parseDonationForm(formData);
  if ("error" in parsed) return parsed;

  const { error } = await supabase
    .from("monetary_donations")
    .insert(parsed.data);
  if (error) {
    return { error: "Could not save the donation. Please try again." };
  }

  revalidateDonationPaths();
  return { success: true };
}

export async function updateDonationAction(
  id: string,
  formData: FormData,
): Promise<DonationActionResult> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "manage");
  if (permissionError) return permissionError;

  const parsed = parseDonationForm(formData);
  if ("error" in parsed) return parsed;

  const { error } = await supabase
    .from("monetary_donations")
    .update(parsed.data)
    .eq("id", id);
  if (error) {
    return { error: "Could not update the donation. Please try again." };
  }

  revalidateDonationPaths();
  return { success: true };
}

export async function deleteDonationAction(
  id: string,
): Promise<DonationActionResult> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "manage");
  if (permissionError) return permissionError;

  const { error } = await supabase
    .from("monetary_donations")
    .delete()
    .eq("id", id);
  if (error) {
    return { error: "Could not delete the donation. Please try again." };
  }

  revalidateDonationPaths();
  return { success: true };
}

// ---------------------------------------------------------------------------
// The giving path (#1389)
// ---------------------------------------------------------------------------

export type GivingSettingsInput = {
  enabled: boolean;
  providerLabel: string;
  url: string;
  mode: GivingMode;
  suggestedAmounts: number[];
  amountParam: string;
  recurringAvailable: boolean;
};

const GIVING_ERROR_MESSAGES: Record<string, string> = {
  PERMISSION_DENIED: "You don't have permission to change these settings.",
  PROVIDER_LABEL_TOO_LONG: `The provider's name must be ${MAX_PROVIDER_LABEL_LENGTH} characters or fewer.`,
  GIVING_MODE_INVALID: "Choose how the giving page opens.",
  GIVING_URL_INVALID:
    "That is not a web address we can publish. It has to start with https:// and name a real site.",
  GIVING_URL_TOO_LONG: `The address must be ${MAX_GIVING_URL_LENGTH} characters or fewer.`,
  GIVING_URL_REQUIRED:
    "Paste the address of your giving page before switching giving on.",
  GIVING_AMOUNTS_INVALID: `Suggested amounts are up to ${MAX_SUGGESTED_AMOUNTS} whole amounts, each between 1 and ${MAX_SUGGESTED_AMOUNT}.`,
  GIVING_AMOUNT_PARAM_INVALID:
    "The amount parameter is the name your provider uses in its own web address, e.g. amount.",
};

/**
 * The seven `giving.*` settings, written through set_giving_settings() --
 * gated on finance:manage rather than the app_settings table's own
 * system_settings:manage, because this panel lives with the feature
 * (docs/portal-navigation.md), exactly as the gear-request settings do.
 *
 * Everything checked here is checked again in the RPC. That is not belt and
 * braces for its own sake: `giving.url` ends up as an `href` on a public page,
 * so the database is where the guarantee has to hold -- a raw PostgREST write
 * must not be able to publish a `javascript:` URL. What this function adds is
 * a sentence instead of a raw error.
 */
export async function updateGivingSettingsAction(
  input: GivingSettingsInput,
): Promise<DonationActionResult> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkPermission(supabase, "finance", "manage");
  if (permissionError) return permissionError;

  const providerLabel = input.providerLabel.trim();
  if (providerLabel.length > MAX_PROVIDER_LABEL_LENGTH) {
    return { error: GIVING_ERROR_MESSAGES.PROVIDER_LABEL_TOO_LONG };
  }
  if (!isGivingMode(input.mode)) {
    return { error: GIVING_ERROR_MESSAGES.GIVING_MODE_INVALID };
  }

  const url = input.url.trim();
  if (url) {
    const urlError = givingUrlError(url);
    if (urlError) return { error: urlError };
  } else if (input.enabled) {
    return { error: GIVING_ERROR_MESSAGES.GIVING_URL_REQUIRED };
  }

  // parseSuggestedAmounts drops anything the RPC would refuse, so comparing
  // its output with what came in is how a typo gets a sentence rather than a
  // silently shorter list of buttons.
  const amounts = parseSuggestedAmounts(input.suggestedAmounts);
  if (amounts.length !== input.suggestedAmounts.length) {
    return { error: GIVING_ERROR_MESSAGES.GIVING_AMOUNTS_INVALID };
  }

  const amountParam = input.amountParam.trim();
  if (amountParam && !AMOUNT_PARAM_PATTERN.test(amountParam)) {
    return { error: GIVING_ERROR_MESSAGES.GIVING_AMOUNT_PARAM_INVALID };
  }

  const { error } = await supabase.rpc("set_giving_settings", {
    p_enabled: input.enabled,
    p_provider_label: providerLabel,
    p_url: url,
    p_mode: input.mode,
    p_suggested_amounts: amounts,
    p_amount_param: amountParam,
    p_recurring_available: input.recurringAvailable,
  });

  if (error) {
    return {
      error:
        GIVING_ERROR_MESSAGES[error.message] ??
        "Could not save these settings. Please try again.",
    };
  }

  revalidatePath("/portal/finance/donations");
  // Three public surfaces read this: the Give card, the Support landing card
  // and the stable redirect.
  revalidatePath("/support");
  revalidatePath("/support/donations");
  revalidatePath("/support/donate");
  return { success: true };
}
