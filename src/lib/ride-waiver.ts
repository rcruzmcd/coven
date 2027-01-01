/**
 * Whose waiver a partner ride needs (#2015), and the words for each. The
 * company's is completed on its own site and noted by staff; the
 * organization's is the participant waiver it already publishes (#686), which
 * each rider accepts through a link of their own.
 */
export const RIDE_WAIVER_SOURCES = [
  {
    key: "company",
    label: "The company's waiver",
    description:
      "You send its link once a payment is confirmed, and mark each rider done.",
  },
  {
    key: "organization",
    label: "Our waiver",
    description:
      "Once the payment is confirmed, each rider who hasn't accepted your participant waiver is emailed a link to it. Nobody can accept for another adult.",
  },
  { key: "none", label: "No waiver", description: "Riders aren't asked." },
] as const;

export type RideWaiverSource = (typeof RIDE_WAIVER_SOURCES)[number]["key"];

export function parseRideWaiverSource(raw: unknown): RideWaiverSource {
  return RIDE_WAIVER_SOURCES.find(({ key }) => key === raw)?.key ?? "company";
}

/** What a rider is told is coming, or null where nothing is. */
export function rideWaiverNotice(
  source: RideWaiverSource,
  companyName: string,
): string | null {
  switch (source) {
    case "company":
      return `Once your payment is confirmed we'll send you ${companyName}'s own waiver, which each rider needs to complete.`;
    case "organization":
      return "Once your payment is confirmed, we'll email any rider who hasn't accepted our waiver yet a link to read and accept it.";
    case "none":
      return null;
  }
}

/**
 * The same on a paid ride whose riders' details are still to come: saving them
 * is what sends the organization's waiver.
 */
export function rideWaiverAfterDetails(
  source: RideWaiverSource,
  companyName: string,
): string | null {
  switch (source) {
    case "company":
      return `Each rider also needs to complete a waiver with ${companyName} before the ride.`;
    case "organization":
      return "Once you've added them, we'll email any rider who hasn't accepted our current waiver a link to read and accept it.";
    case "none":
      return null;
  }
}

export const GUARDIAN_NAME_MAX_LENGTH = 120;

export const RIDE_WAIVER_LINK_INVALID =
  "This link no longer works. A newer email may have replaced it, or the ride may have changed. Please contact the organizers for a new one.";

export const RIDE_WAIVER_ERROR_MESSAGES: Record<string, string> = {
  LINK_INVALID: RIDE_WAIVER_LINK_INVALID,
  RATE_LIMITED: "Too many attempts. Please try again in a few minutes.",
  WAIVER_CHANGED:
    "The waiver was updated while this page was open. Reload the page and read it again.",
  WAIVER_UNAVAILABLE:
    "The waiver isn't available right now. Please contact the organizers.",
  RIDE_GUARDIAN_NAME_INVALID: "Enter your own full name.",
  RIDE_GUARDIAN_NOT_ALLOWED:
    "Everyone at this event has to be 18 or over, so a guardian can't accept for a rider.",
};

/** What one rider's link opens; `ride_waiver_by_token()`. */
export type RideWaiverLink = {
  eventId: string;
  eventName: string;
  companyName: string;
  riderName: string;
  minorsAllowed: boolean;
  acceptedAt: string | null;
  version: number | null;
};

export function toRideWaiverLink(raw: unknown): RideWaiverLink | null {
  const row = (raw ?? {}) as Record<string, unknown>;
  if (typeof row.event_id !== "string" || typeof row.rider_name !== "string") {
    return null;
  }
  return {
    eventId: row.event_id,
    eventName: String(row.event_name ?? ""),
    companyName: String(row.company_name ?? ""),
    riderName: row.rider_name,
    minorsAllowed: row.minors_allowed === true,
    acceptedAt: typeof row.accepted_at === "string" ? row.accepted_at : null,
    version: typeof row.version === "number" ? row.version : null,
  };
}
