"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  parseDonationEdit,
  type DonationEditInput,
} from "./donation-edit-form";
import { checkAnyPermission } from "@/lib/auth/permissions";
import { checkUser } from "@/lib/auth/current-user";
import { labelsHref } from "@/lib/inventory-labels";
import { getInventoryTagSettings } from "@/lib/inventory-tags";
import type {
  DonationGiveawayGrant,
  GiveawayTicketTotal,
} from "../../home/donation-core";
import type { DescribedItemCode } from "../../home/item-codes-panel";

export type SaveDonationEditResult =
  | {
      error: string;
      /** Added items' problems, keyed `items.<index>.<field>` against the
       *  additions, for the item table to show on its rows. */
      fields?: Record<string, string>;
    }
  | {
      success: true;
      /** Codes given to added items, in the order they were entered. */
      codes: DescribedItemCode[];
      /** Prints the added items' labels; null when there is nothing to
       *  print or the reader cannot open the page. */
      labelsHref: string | null;
      /** The donation's ticket totals, when adding or removing items changed
       *  them. */
      giveaway: DonationGiveawayGrant | null;
    };

/** What the RPC's refusals mean to the person saving (`hint` -> message). */
const REFUSALS: Record<string, (message: string) => string> = {
  item_not_removable: (message) => `${message}.`,
  last_item: () =>
    "A donation needs at least one item. Add the right item before removing the last one.",
  sponsor_donation: (message) => `${message}.`,
  asset_tag_not_numbered: (message) =>
    `${message}. Scan a numbered code, or clear it to save the item without one.`,
  asset_tag_unavailable: (message) =>
    `${message}. Scan a different label, or clear it to have a new code created.`,
};

/**
 * Saves the edit sheet in one transaction (#1976): the donation's date, notes
 * and event, edits to its items, items added and items removed. A failure
 * saves nothing.
 */
export async function saveDonationEditAction(
  donationId: string,
  input: DonationEditInput,
): Promise<SaveDonationEditResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to update a donation.",
  );
  if ("error" in userResult) return userResult;
  // The donation itself: as before. Its items: who may edit an item (see
  // updateInventoryItemAction). The RPC checks both again.
  const permissionError = await checkAnyPermission(supabase, [
    { resource: "finance", level: "manage" },
    { resource: "inventory", level: "manage" },
  ]);
  if (permissionError) return permissionError;
  const changesItems =
    input.updates.length + input.additions.length + input.removals.length > 0;
  if (changesItems) {
    const itemsError = await checkAnyPermission(supabase, [
      { resource: "inventory", level: "manage" },
      { resource: "inventory_intake", level: "manage" },
    ]);
    if (itemsError) return itemsError;
  }

  const parsed = parseDonationEdit(input);
  if ("error" in parsed) {
    return {
      error: parsed.error,
      fields: parsed.errors
        ? Object.fromEntries(parsed.errors.map((i) => [i.field, i.error]))
        : undefined,
    };
  }

  const { data, error } = await supabase.rpc("update_donation_with_items", {
    p_donation_id: donationId,
    ...parsed.data,
  });
  if (error) {
    const refusal = error.hint ? REFUSALS[error.hint] : undefined;
    return {
      error: refusal
        ? refusal(error.message)
        : "Could not save the donation. Please try again.",
    };
  }

  revalidatePath("/portal/inventory/donations");
  revalidatePath("/portal/inventory/items");
  revalidatePath("/portal/home");
  revalidatePath("/portal/events");

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        added_item_ids: string[] | null;
        added_asset_tags: (string | null)[] | null;
        giveaway_id: string | null;
        untiered_item_ids: string[] | null;
        tickets_changed: boolean;
      }
    | undefined;
  const itemIds = row?.added_item_ids ?? [];
  const tags = row?.added_asset_tags ?? [];
  const additions = parsed.data.p_additions;
  const codes = itemIds.flatMap((itemId, index) => {
    const code = tags[index];
    return code
      ? [{ itemId, code, description: additions[index]?.description ?? "" }]
      : [];
  });

  return {
    success: true,
    codes,
    labelsHref: await addedLabelsHref(supabase, codes),
    giveaway:
      row?.giveaway_id && row.tickets_changed
        ? {
            giveawayId: row.giveaway_id,
            totals: await ticketTotals(supabase, row.giveaway_id, donationId),
            untieredItemIds: row.untiered_item_ids ?? [],
          }
        : null,
  };
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Intake's rule (createDonationAction): offered to a reader who can open the
 *  print page, and not on numbered codes only, where every code came off a
 *  label already printed. */
async function addedLabelsHref(
  supabase: Client,
  codes: DescribedItemCode[],
): Promise<string | null> {
  if (codes.length === 0) return null;
  const [permissionError, { numberedOnly }] = await Promise.all([
    checkAnyPermission(supabase, [
      { resource: "inventory", level: "view" },
      { resource: "inventory_intake", level: "manage" },
    ]),
    getInventoryTagSettings(supabase),
  ]);
  if (permissionError || numberedOnly) return null;
  return labelsHref(codes.map((code) => code.itemId));
}

/** The donation is saved either way, so a failed read is no tickets shown,
 *  not a failed save. */
async function ticketTotals(
  supabase: Client,
  giveawayId: string,
  donationId: string,
): Promise<GiveawayTicketTotal[]> {
  const { data } = await supabase.rpc("giveaway_ticket_totals", {
    p_giveaway_id: giveawayId,
    p_donation_id: donationId,
    p_sale_id: null,
  });
  return (data ?? []) as GiveawayTicketTotal[];
}
