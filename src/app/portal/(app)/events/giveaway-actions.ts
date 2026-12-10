"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  parseGiveawayForm,
  parseGiveawayPrizeForm,
  parseGiveawayWinnerForm,
} from "./giveaway-form";
import { checkEventAccess } from "@/lib/auth/event-access";
import { checkUser } from "@/lib/auth/current-user";
import { fillEventPeople } from "@/lib/events/event-people";

export type GiveawayWinner = {
  id: string;
  giveaway_prize_id: string;
  winner_name: string;
  winner_contact: string | null;
  winner_person_id: string | null;
  distribution_status: string;
  distributed_at: string | null;
  notes: string | null;
};

export type GiveawayPrizeDonor = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
};

export type GiveawayPrize = {
  id: string;
  giveaway_id: string;
  prize_name: string;
  donor_person_id: string | null;
  donor: GiveawayPrizeDonor | null;
  estimated_value: number | string | null;
  notes: string | null;
  source_inventory_item_id: string | null;
  source_monetary_donation_id: string | null;
  /** Which draw bucket this prize is pulled from (issue #5). Null for prizes
   *  on a giveaway that isn't using buckets. */
  bucket_id: string | null;
  source_item: { id: string; description: string } | null;
  source_donation: { id: string; amount: number | string } | null;
  giveaway_winners: GiveawayWinner | null;
};

export type AvailableGiveawaySourceDonor = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
};

export type AvailableInventoryItemSource = {
  id: string;
  description: string;
  face_value: number | string | null;
  /** Donated to this event, rather than general inventory. */
  fromEvent?: boolean;
  donor: AvailableGiveawaySourceDonor | null;
};

export type AvailableMonetaryDonationSource = {
  id: string;
  amount: number | string;
  donor: AvailableGiveawaySourceDonor | null;
};

export type Giveaway = {
  id: string;
  event_id: string;
  name: string | null;
  /** Retired hand-entered figures (#1577), read only to show the archive. */
  tickets_sold: number;
  revenue_amount: number | string;
  drawing_date: string | null;
  notes: string | null;
  giveaway_prizes: GiveawayPrize[];
};

export type GiveawayActionResult = { error: string } | { success: true };

// The prize RPCs reserve the linked inventory item, so they can fail for a
// reason the user can act on: someone else claimed the item first. Every
// other DB error stays a generic message, per the convention elsewhere.
function prizeSourceError(
  error: { message?: string } | null,
  fallback: string,
): string {
  if (error?.message?.includes("ITEM_NOT_AVAILABLE")) {
    return "That donation is no longer available — it may have been used for another prize or distributed. Refresh and pick another.";
  }
  return `${fallback} Please try again.`;
}

export async function getEventGiveawayAction(
  eventId: string,
): Promise<{ data: Giveaway | null } | { error: string }> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "view",
    eventId,
  });
  if (permissionError) return permissionError;

  const { data, error } = await supabase
    .from("giveaways")
    .select(
      "id, event_id, name, tickets_sold, revenue_amount, drawing_date, notes, giveaway_prizes(id, giveaway_id, prize_name, donor_person_id, donor:people(id, name, email, phone), estimated_value, notes, source_inventory_item_id, source_monetary_donation_id, bucket_id, giveaway_winners(id, giveaway_prize_id, winner_name, winner_contact, winner_person_id, distribution_status, distributed_at, notes))",
    )
    .eq("event_id", eventId)
    .order("created_at", {
      referencedTable: "giveaway_prizes",
      ascending: true,
    })
    .order("created_at", {
      referencedTable: "giveaway_prizes.giveaway_winners",
      ascending: true,
    })
    .maybeSingle();

  if (error) {
    return {
      error: "Could not load the giveaway for this event. Please try again.",
    };
  }

  const giveaway = (data as unknown as Giveaway) ?? null;
  if (!giveaway) return { data: null };
  await fillEventPeople(supabase, eventId, giveaway.giveaway_prizes, [
    ["donor_person_id", "donor"],
  ]);

  // giveaway_prizes RLS is scoped to events:*, but inventory_items/
  // monetary_donations are scoped to inventory:*/finance:* -- an
  // event_coordinator can read the source id columns above but not embed
  // those tables directly, so a security-definer RPC resolves the display
  // label for any sourced prize (see 20260830200000).
  const sourcedPrizeIds = giveaway.giveaway_prizes.filter(
    (prize) =>
      prize.source_inventory_item_id || prize.source_monetary_donation_id,
  );
  if (sourcedPrizeIds.length > 0) {
    const { data: sources } = await supabase.rpc("get_giveaway_prize_sources", {
      p_giveaway_id: giveaway.id,
    });
    const sourcesByPrizeId = new Map(
      (
        (sources ?? []) as {
          id: string;
          source_item: { id: string; description: string } | null;
          source_donation: { id: string; amount: number | string } | null;
        }[]
      ).map((source) => [source.id, source]),
    );
    giveaway.giveaway_prizes = giveaway.giveaway_prizes.map((prize) => ({
      ...prize,
      source_item: sourcesByPrizeId.get(prize.id)?.source_item ?? null,
      source_donation: sourcesByPrizeId.get(prize.id)?.source_donation ?? null,
    }));
  } else {
    giveaway.giveaway_prizes = giveaway.giveaway_prizes.map((prize) => ({
      ...prize,
      source_item: null,
      source_donation: null,
    }));
  }

  return { data: giveaway };
}

export async function upsertEventGiveawayAction(
  eventId: string,
  formData: FormData,
): Promise<GiveawayActionResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to update the giveaway.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
    eventId,
  });
  if (permissionError) return permissionError;

  const parsed = parseGiveawayForm(formData);
  if ("error" in parsed) return parsed;
  const { name, drawingDate, notes } = parsed.data;

  const { error } = await supabase.from("giveaways").upsert(
    {
      event_id: eventId,
      name,
      // tickets_sold, ticket_price and revenue_amount are retired (#1577) and
      // left as they are, so a hand-entered figure stays archived.
      drawing_date: drawingDate,
      notes,
    },
    { onConflict: "event_id" },
  );

  if (error) {
    return { error: "Could not save the giveaway. Please try again." };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

export async function createGiveawayPrizeAction(
  giveawayId: string,
  donorPersonId: string | null,
  formData: FormData,
  sourceInventoryItemId: string | null = null,
  sourceMonetaryDonationId: string | null = null,
): Promise<GiveawayActionResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to add a prize.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
  });
  if (permissionError) return permissionError;

  const parsed = parseGiveawayPrizeForm(formData);
  if ("error" in parsed) return parsed;
  const { prizeName, estimatedValue, notes } = parsed.data;

  // Writing the prize and reserving its inventory item have to happen
  // together, and inventory_items is out of reach of an event_coordinator's
  // own RLS -- hence the security-definer RPC (see 20260901070000).
  const { error } = await supabase.rpc("create_giveaway_prize", {
    p_giveaway_id: giveawayId,
    p_prize_name: prizeName,
    p_donor_person_id: donorPersonId,
    p_estimated_value: estimatedValue,
    p_notes: notes,
    p_source_inventory_item_id: sourceInventoryItemId,
    p_source_monetary_donation_id: sourceMonetaryDonationId,
  });

  if (error) {
    return { error: prizeSourceError(error, "Could not save the prize.") };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

export async function updateGiveawayPrizeAction(
  prizeId: string,
  donorPersonId: string | null,
  formData: FormData,
  sourceInventoryItemId: string | null = null,
  sourceMonetaryDonationId: string | null = null,
): Promise<GiveawayActionResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to edit a prize.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
  });
  if (permissionError) return permissionError;

  const parsed = parseGiveawayPrizeForm(formData);
  if ("error" in parsed) return parsed;
  const { prizeName, estimatedValue, notes } = parsed.data;

  const { error } = await supabase.rpc("update_giveaway_prize", {
    p_prize_id: prizeId,
    p_prize_name: prizeName,
    p_donor_person_id: donorPersonId,
    p_estimated_value: estimatedValue,
    p_notes: notes,
    p_source_inventory_item_id: sourceInventoryItemId,
    p_source_monetary_donation_id: sourceMonetaryDonationId,
  });

  if (error) {
    return { error: prizeSourceError(error, "Could not update the prize.") };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

export async function listAvailableGiveawaySourcesAction(
  eventId: string,
  /**
   * When editing a prize, pass its id so its own current source is offered
   * alongside the unlinked ones -- otherwise it would be missing from its
   * own dropdown, since the RPC excludes everything already linked.
   */
  includePrizeId: string | null = null,
): Promise<
  | {
      data: {
        inventoryItems: AvailableInventoryItemSource[];
        monetaryDonations: AvailableMonetaryDonationSource[];
      };
    }
  | { error: string }
> {
  const supabase = await createSupabaseServerClient();
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
    eventId,
  });
  if (permissionError) return permissionError;

  const { data, error } = await supabase.rpc(
    "list_available_giveaway_sources",
    { p_event_id: eventId, p_include_prize_id: includePrizeId },
  );

  if (error) {
    return { error: "Could not load available donations. Please try again." };
  }

  const result = data as {
    inventoryItems: AvailableInventoryItemSource[];
    monetaryDonations: AvailableMonetaryDonationSource[];
  };

  return { data: result };
}

export async function deleteGiveawayPrizeAction(
  id: string,
): Promise<GiveawayActionResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to remove a prize.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
  });
  if (permissionError) return permissionError;

  // Goes through the RPC so a linked inventory item is released back to
  // 'available' in the same transaction as the delete (20260901070000).
  const { error } = await supabase.rpc("delete_giveaway_prize", {
    p_prize_id: id,
  });
  if (error) {
    return { error: "Could not remove the prize. Please try again." };
  }

  revalidatePath("/portal/events");
  return { success: true };
}

export async function upsertGiveawayWinnerAction(
  prizeId: string,
  formData: FormData,
): Promise<GiveawayActionResult> {
  const supabase = await createSupabaseServerClient();
  const userResult = await checkUser(
    supabase,
    "You must be signed in to record a winner.",
  );
  if ("error" in userResult) return userResult;
  const permissionError = await checkEventAccess(supabase, {
    table: "giveaways",
    level: "manage",
  });
  if (permissionError) return permissionError;

  const parsed = parseGiveawayWinnerForm(formData);
  if ("error" in parsed) return parsed;
  const {
    winnerName,
    winnerContact,
    winnerPersonId,
    distributionStatus,
    distributedAt,
    notes,
  } = parsed.data;

  // Goes through the RPC so that a prize backed by an inventory item moves
  // that item with the winner -- to 'distributed' when the prize is handed
  // over, back to 'reserved' when that is undone -- in the same transaction
  // (20260914000000). Writing giveaway_winners directly left such items
  // reserved forever.
  const { error } = await supabase.rpc("upsert_giveaway_winner", {
    p_prize_id: prizeId,
    p_winner_name: winnerName,
    p_winner_contact: winnerContact,
    p_winner_person_id: winnerPersonId,
    p_distribution_status: distributionStatus,
    p_distributed_at: distributedAt,
    p_notes: notes,
  });

  if (error) {
    if (error.message.includes("No such person")) {
      return { error: "That person could not be found. Pick them again." };
    }
    return { error: "Could not save the winner. Please try again." };
  }

  revalidatePath("/portal/events");
  revalidatePath("/portal/inventory/items");
  revalidatePath("/portal/inventory/distribution");
  return { success: true };
}
