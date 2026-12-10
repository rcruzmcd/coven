import type { ParseResult } from "@/lib/forms";
import {
  parseDonationInput,
  validateDonationItems,
  type DonationItemInput,
  type DonationRpcArgs,
} from "../../home/donation-form";

const CONDITIONS = ["new", "like_new", "good", "fair", "poor"] as const;
const INTENDED_USES = ["gear_library", "giveaway", "internal"] as const;

/** An edit to an item already on the donation: its whole editable state. */
export type DonationItemEdit = {
  id: string;
  description: string;
  categoryId: string;
  /** The "Other" category's detail; ignored for any other category. */
  categoryDetail: string;
  categoryIsOther: boolean;
  size: string;
  gender: string;
  condition: string;
  /** As typed: "" for none. */
  faceValue: string;
  intendedUse: string;
  notes: string;
};

export type DonationItemRemoval = { id: string; reason: string };

/** Everything the edit sheet saves at once (#1976). */
export type DonationEditInput = {
  /** "YYYY-MM-DD", bound straight to the `date` column (#1053). */
  donatedAt: string;
  notes: string;
  /** "" for no event. */
  eventId: string;
  updates: DonationItemEdit[];
  /** New items, in intake's shape and under intake's rules. */
  additions: DonationItemInput[];
  removals: DonationItemRemoval[];
};

export type DonationEditRpcArgs = {
  p_donated_at: string;
  p_notes: string | null;
  p_event_id: string | null;
  p_updates: {
    id: string;
    description: string;
    category_id: string;
    type: string | null;
    size: string | null;
    gender: string | null;
    condition: string;
    face_value: number | null;
    intended_use: string;
    notes: string | null;
  }[];
  p_additions: DonationRpcArgs["p_items"];
  p_removals: DonationItemRemoval[];
};

/**
 * Checks the whole edit and shapes it for update_donation_with_items. Added
 * items' problems come back as `errors`, keyed `items.<index>.<field>` against
 * `additions` exactly as intake's are, so the same item table can show them.
 * The RPC re-checks what it must: it is reachable without this parser.
 */
export function parseDonationEdit(
  input: DonationEditInput,
): ParseResult<DonationEditRpcArgs> {
  const donatedAt = input.donatedAt.trim();
  if (!donatedAt) {
    return { error: "Date received is required.", field: "donatedAt" };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(donatedAt)) {
    return { error: "Enter a valid date received.", field: "donatedAt" };
  }

  const updates: DonationEditRpcArgs["p_updates"] = [];
  for (const item of input.updates) {
    const description = item.description.trim();
    const label = description || "An item";
    if (!description) return { error: "Item description is required." };
    if (!item.categoryId) return { error: `${label}: category is required.` };
    const detail = item.categoryDetail.trim();
    if (item.categoryIsOther && !detail) {
      return {
        error: `${label}: describe the item when the category is Other.`,
      };
    }
    if (!CONDITIONS.includes(item.condition as (typeof CONDITIONS)[number])) {
      return { error: `${label}: select a valid condition.` };
    }
    if (
      !INTENDED_USES.includes(
        item.intendedUse as (typeof INTENDED_USES)[number],
      )
    ) {
      return { error: `${label}: select a valid intended use.` };
    }
    const faceValue = item.faceValue.trim() ? Number(item.faceValue) : null;
    if (faceValue !== null && (Number.isNaN(faceValue) || faceValue < 0)) {
      return { error: `${label}: face value must be a positive number.` };
    }
    updates.push({
      id: item.id,
      description,
      category_id: item.categoryId,
      // Null for every category but "Other", so a reclassified item doesn't
      // keep a stale detail (#667).
      type: item.categoryIsOther ? detail : null,
      size: item.size.trim() || null,
      gender: item.gender || null,
      condition: item.condition,
      face_value: faceValue,
      intended_use: item.intendedUse,
      notes: item.notes.trim() || null,
    });
  }

  const removals: DonationItemRemoval[] = [];
  for (const removal of input.removals) {
    const reason = removal.reason.trim();
    if (!reason) return { error: "Say why each item is being removed." };
    removals.push({ id: removal.id, reason });
  }

  let additions: DonationEditRpcArgs["p_additions"] = [];
  if (input.additions.length) {
    const issues = validateDonationItems(input.additions);
    if (issues.length) {
      return { error: issues[0].error, field: issues[0].field, errors: issues };
    }
    // Intake's own shaping; the donor fields it also needs are moot here.
    const parsed = parseDonationInput({
      isAnonymous: true,
      items: input.additions,
    });
    if ("error" in parsed) return parsed;
    additions = parsed.data.p_items;
  }

  return {
    data: {
      p_donated_at: donatedAt,
      p_notes: input.notes.trim() || null,
      p_event_id: input.eventId.trim() || null,
      p_updates: updates,
      p_additions: additions,
      p_removals: removals,
    },
  };
}
