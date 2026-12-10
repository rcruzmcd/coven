import type { FieldIssue, ParseResult } from "@/lib/forms";
import { OTHER_CATEGORY_KEY } from "@/lib/inventory";
import { parseNumberedTag } from "@/lib/inventory-tags";

export type DonationItemInput = {
  description: string;
  size?: string;
  /** Controlled category key (issue #667). */
  categoryKey: string;
  /** Free-text detail, required only when the category is "Other". */
  categoryDetail?: string;
  gender?: string;
  condition: string;
  faceValue?: number | null;
  notes?: string;
  intendedUse?: string;
  /** Tier key (e.g. "gold") when the staffer picks one; otherwise the
   *  giveaway's keyword hints suggest it server-side. */
  giveawayTier?: string;
  /** Full URL of the item's photo (issue #781) -- a gear-photos object uploaded
   *  from the device, or a pasted external link. */
  photoUrl?: string;
  /** A pre-printed blank label scanned at intake (#1420), bound to the item
   *  instead of generating a code. Absent, the item gets a new code. */
  assetTag?: string;
  /** A manufacturer UPC/EAN read off the item as it arrived (#1420). */
  barcode?: string;
};

export type CreateDonationInput = {
  /** An anonymous donation has no donor (#1592): no person is recorded, and
   *  readers label it "Anonymous". */
  isAnonymous: boolean;
  /** The donor, picked from People. The form always sends one for a named
   *  donor; the name/email fields below are the path for a caller that types
   *  a donor in instead, and create (or match by email) a person. */
  donorId?: string;
  donorName?: string;
  donorEmail?: string;
  donorPhone?: string;
  /** Describes a person created from donorName. Defaults to "individual". */
  sourceType?: string;
  donorNotes?: string;
  /** Notes on the donation itself. */
  notes?: string;
  items: DonationItemInput[];
  eventId?: string;
  /** The day the gear arrived, "YYYY-MM-DD", read in the browser's timezone
   *  (`todayInBrowser`). Absent falls back to the database's `current_date`,
   *  which is a day ahead for an evening intake west of Greenwich (#1053). */
  donatedOn?: string;
};

const SOURCE_TYPES = [
  "individual",
  "brand",
  "organization",
  "event",
  "other",
] as const;
const CONDITIONS = ["new", "like_new", "good", "fair", "poor"] as const;
const INTENDED_USES = ["gear_library", "giveaway", "internal"] as const;
// The shapes parseScannedTag (src/lib/inventory-tags.ts) accepts as a bare
// code and as a manufacturer barcode.
const ASSET_TAG_PATTERN = /^[A-Za-z0-9]{4,16}$/;
const BARCODE_PATTERN = /^[0-9]{8,14}$/;

export type DonationRpcArgs = {
  p_donor_name: string | null;
  p_donor_is_anonymous: boolean;
  p_donor_source_type: string;
  p_donor_email: string | null;
  p_donor_phone: string | null;
  p_donor_notes: string | null;
  p_items: {
    description: string;
    size: string | null;
    category_key: string;
    type: string | null;
    gender: string | null;
    condition: string;
    face_value: number | null;
    notes: string | null;
    intended_use: string;
    giveaway_tier: string | null;
    photo_url: string | null;
    asset_tag: string | null;
    barcode: string | null;
  }[];
  p_event_id: string | null;
  p_donated_at: string | null;
  p_donor_id: string | null;
  p_notes: string | null;
};

/**
 * Every problem with a donation's items, in item order (#1975) -- not just the
 * first, so the intake form can mark all of them on one save. The form runs it
 * before sending and the parser below runs it again; the RPC stays the last
 * word. `field` is `items.<index>.<key of DonationItemInput>`.
 */
export function validateDonationItems(
  items: DonationItemInput[],
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const assetTags = new Set<string>();
  items.forEach((item, i) => {
    const label = `Item ${i + 1}`;
    const fail = (key: keyof DonationItemInput, error: string) =>
      issues.push({ field: `items.${i}.${key}`, error: `${label}: ${error}` });

    // Also a check constraint since #1122 (inventory_items_description_not_blank):
    // create_donation_with_items is reachable over PostgREST without this
    // parser, and an item nothing names is a row nobody can act on.
    if (!item.description.trim())
      fail("description", "description is required.");
    if (!item.categoryKey.trim()) {
      fail("categoryKey", "category is required.");
    } else if (
      item.categoryKey === OTHER_CATEGORY_KEY &&
      !item.categoryDetail?.trim()
    ) {
      fail("categoryDetail", "describe the item when the category is Other.");
    }
    if (!item.condition) {
      fail("condition", "condition is required.");
    } else if (
      !CONDITIONS.includes(item.condition as (typeof CONDITIONS)[number])
    ) {
      fail("condition", "select a valid condition.");
    }
    if (
      item.faceValue != null &&
      (Number.isNaN(item.faceValue) || item.faceValue < 0)
    ) {
      fail("faceValue", "face value must be a positive number.");
    }
    if (
      item.intendedUse != null &&
      !INTENDED_USES.includes(
        item.intendedUse as (typeof INTENDED_USES)[number],
      )
    ) {
      fail("intendedUse", "select a valid intended use.");
    }
    // Same rule as `events.flier_url`'s check constraint, applied here because
    // an unvalidated value ends up in next/image's `new URL()` at render, which
    // throws and takes the whole page down. The RPC re-checks it (20260907170000)
    // since it is reachable over PostgREST without going through this parser.
    if (item.photoUrl?.trim() && !/^https?:\/\//i.test(item.photoUrl.trim())) {
      fail("photoUrl", "the photo link must start with http:// or https://.");
    }
    const assetTag = item.assetTag?.trim().toUpperCase();
    if (assetTag) {
      if (!ASSET_TAG_PATTERN.test(assetTag) && !parseNumberedTag(assetTag)) {
        fail("assetTag", `“${assetTag}” is not a label code.`);
      } else if (assetTags.has(assetTag)) {
        // One label, one piece. The RPC refuses the second bind too, but only
        // after the first item is written; this names the item.
        fail("assetTag", `label ${assetTag} is already on another item.`);
      }
      assetTags.add(assetTag);
    }
    if (item.barcode?.trim() && !BARCODE_PATTERN.test(item.barcode.trim())) {
      fail("barcode", "a barcode is 8 to 14 digits.");
    }
  });
  return issues;
}

export function parseDonationInput(
  input: CreateDonationInput,
): ParseResult<DonationRpcArgs> {
  const donorId = input.isAnonymous ? "" : input.donorId?.trim() || "";
  const donorName = input.donorName?.trim() ?? "";
  if (!input.isAnonymous && !donorId && !donorName) {
    return {
      error: "Pick a donor, or mark the donation anonymous.",
      field: "donorId",
    };
  }
  const sourceType = input.sourceType || "individual";
  if (!SOURCE_TYPES.includes(sourceType as (typeof SOURCE_TYPES)[number])) {
    return { error: "Select a valid donor source.", field: "sourceType" };
  }
  if (!input.items.length) {
    return { error: "Add at least one item to the donation.", field: "items" };
  }

  const issues = validateDonationItems(input.items);
  if (issues.length) {
    return { error: issues[0].error, field: issues[0].field, errors: issues };
  }

  return {
    data: {
      // A picked donor is the whole answer; the typed-in fields only describe
      // a person the RPC would otherwise create.
      p_donor_name: input.isAnonymous || donorId ? null : donorName,
      p_donor_is_anonymous: input.isAnonymous,
      p_donor_source_type: sourceType,
      p_donor_email:
        input.isAnonymous || donorId ? null : input.donorEmail?.trim() || null,
      p_donor_phone:
        input.isAnonymous || donorId ? null : input.donorPhone?.trim() || null,
      p_donor_notes:
        input.isAnonymous || donorId ? null : input.donorNotes?.trim() || null,
      p_items: input.items.map((item) => ({
        description: item.description.trim(),
        size: item.size?.trim() || null,
        category_key: item.categoryKey.trim(),
        type: item.categoryDetail?.trim() || null,
        gender: item.gender || null,
        condition: item.condition,
        face_value: item.faceValue ?? null,
        notes: item.notes?.trim() || null,
        intended_use: item.intendedUse || "gear_library",
        giveaway_tier: item.giveawayTier?.trim() || null,
        photo_url: item.photoUrl?.trim() || null,
        asset_tag: item.assetTag?.trim().toUpperCase() || null,
        barcode: item.barcode?.trim() || null,
      })),
      p_event_id: input.eventId ?? null,
      p_donated_at: input.donatedOn?.trim() || null,
      p_donor_id: donorId || null,
      p_notes: input.notes?.trim() || null,
    },
  };
}
