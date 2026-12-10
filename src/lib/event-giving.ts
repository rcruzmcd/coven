/**
 * Per-event giving (#1952, finance spec §5.25): one event's giving link,
 * the label of where it opens, an optional goal and end date, and whether the
 * public event page may show it.
 *
 * Provider-agnostic, like `@/lib/giving`: a URL and a free-text label, never a
 * vendor enum. The URL rule is `givingUrlError()`, shared with the tenant-wide
 * link and mirrored by `is_valid_giving_url()` in the database.
 */
import { isValidGivingUrl } from "@/lib/giving";
import { todayInZone, utcDateFromIsoDay } from "@/lib/time";

/**
 * `share_only`: portal and stable redirect (#1953) only, for providers whose
 * terms forbid publishing a fundraiser on a public website. `public`: a
 * "Support this event" card on the public event page.
 */
export type EventGivingVisibility = "share_only" | "public";

export const EVENT_GIVING_VISIBILITIES: readonly {
  value: EventGivingVisibility;
  label: string;
  description: string;
}[] = [
  {
    value: "share_only",
    label: "Share by link only",
    description:
      "The link stays off the public site. Share it yourself by email, social posts or a flyer. Use this when your provider forbids publishing the fundraiser on a website.",
  },
  {
    value: "public",
    label: "Show on the event page",
    description:
      "A Support this event card on the public event page opens the link until the end date.",
  },
];

export function isEventGivingVisibility(
  value: unknown,
): value is EventGivingVisibility {
  return value === "share_only" || value === "public";
}

/** `numeric(12, 2)`'s ceiling, less a cent. */
export const MAX_EVENT_GIVING_GOAL = 9_999_999_999.99;

/**
 * A typed goal as a number, null for blank, or "invalid". Whole or to the
 * cent, positive, and under the column's ceiling.
 */
export function parseEventGivingGoal(raw: string): number | null | "invalid" {
  const trimmed = raw.trim().replace(/[$,]/g, "");
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return "invalid";
  const goal = Number(trimmed);
  if (!(goal > 0) || goal > MAX_EVENT_GIVING_GOAL) return "invalid";
  return goal;
}

/**
 * Whether the giving window is still open: no end date, or today in the
 * event's own zone is on or before it. The end date is the last day offered.
 */
export function eventGivingIsOpen(
  endsOn: string | null,
  timeZone: string,
  now: Date = new Date(),
): boolean {
  return !endsOn || todayInZone(timeZone, now) <= endsOn;
}

/** What the public event page's Support card needs. */
export type PublicEventGiving = {
  url: string;
  providerLabel: string;
  goal: number | null;
  endsOn: string | null;
};

/**
 * A `public_events` row's giving fields, or null when nothing should render.
 *
 * The view already withholds them for a `share_only` event and after the end
 * date. This checks both conditions it can see again, so a page rendered just
 * before midnight and served after it cannot offer a closed fundraiser.
 */
export function publicEventGiving(
  row: {
    giving_url?: string | null;
    giving_provider_label?: string | null;
    giving_goal?: number | string | null;
    giving_ends_on?: string | null;
    timezone: string;
  },
  now: Date = new Date(),
): PublicEventGiving | null {
  const url = row.giving_url?.trim() ?? "";
  if (!url || !isValidGivingUrl(url)) return null;
  const endsOn = row.giving_ends_on ?? null;
  if (!eventGivingIsOpen(endsOn, row.timezone, now)) return null;
  const goal = row.giving_goal == null ? null : Number(row.giving_goal);
  return {
    url,
    providerLabel: row.giving_provider_label?.trim() ?? "",
    goal: goal !== null && Number.isFinite(goal) && goal > 0 ? goal : null,
    endsOn,
  };
}

/** A goal as "$1,500" or "$1,500.50". */
export function formatEventGivingGoal(goal: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(goal) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(goal);
}

/** A "YYYY-MM-DD" end date as "December 20, 2026", the day as typed. */
export function formatEventGivingEndsOn(day: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    dateStyle: "long",
  }).format(utcDateFromIsoDay(day));
}
