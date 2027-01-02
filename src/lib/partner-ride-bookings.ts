/**
 * Staff's view of an event's partner ride bookings (#2005): the figures, the
 * filters and the words, shared by the ride page, the event's card, the
 * registrants list and the CSV. `@/lib/portal/event-ride` reads the rows.
 */
import type { StatusTone } from "@/components/portal/status-badge";
import type { PaymentMethod } from "@/lib/payment-methods";
import type { RideBookingStatus } from "@/lib/partner-ride-request";
import type { RideWaiverSource } from "@/lib/ride-waiver";
import {
  RIDER_ERROR_MESSAGES,
  riderIsIncomplete,
  type RideStop,
} from "@/lib/ride-riders";

export type RideRider = {
  id: string;
  /** Null once the registration is anonymized. */
  name: string | null;
  email: string | null;
  phone: string | null;
  /** A stop's key (#2015). */
  stop: string | null;
  /**
   * When they had the waiver this ride needs: staff's mark for the company's,
   * their own acceptance for the organization's (#2015).
   */
  waiverCompletedAt: string | null;
  waiverMarkedByName: string | null;
  /** Who accepted the organization's waiver for a rider under 18. */
  waiverGuardianName: string | null;
  /** When their own link to it was last emailed. */
  waiverLinkSentAt: string | null;
};

export type StaffRideBooking = {
  id: string;
  registrationId: string;
  /** Who registered. */
  name: string;
  hasEmail: boolean;
  seats: number;
  amount: number;
  /** The method's name, or its key once it has left the tenant's list. */
  paymentMethod: string;
  status: RideBookingStatus;
  requestedAt: string;
  paymentReportedAt: string | null;
  confirmedAt: string | null;
  confirmedByName: string | null;
  /** Null on a confirmed booking: the waiver email never went. */
  instructionsSentAt: string | null;
  /** The last payment or waiver reminder staff sent (#2007). */
  lastRemindedAt: string | null;
  refundedAt: string | null;
  /** Staff decided not to refund it. Never set with `refundedAt`. */
  refundKeptAt: string | null;
  /** Who refunded it, or kept the payment. */
  refundSettledByName: string | null;
  /** Unpaid, and the ride's payment deadline has gone by. */
  pastDeadline: boolean;
  /** Live, with a rider whose contact details or stop are missing (#2015). */
  detailsMissing: boolean;
  /** False on a ride that asks for no waiver. */
  needsWaiver: boolean;
  riders: RideRider[];
};

/** Null when the event's switch is off, or no ride has been set up. */
export type EventRide = {
  companyName: string;
  seats: number;
  pricePerSeat: number;
  /** ISO; the event's start where staff set none. */
  paymentDeadline: string;
  /** The tenant's methods this ride takes. */
  paymentMethods: PaymentMethod[];
  waiverSource: RideWaiverSource;
  /** Whether there is one to complete: a link or instructions, or our own in force. */
  hasWaiver: boolean;
  /** False on an event of 18 and over. */
  minorsAllowed: boolean;
  stops: RideStop[];
  bookings: StaffRideBooking[];
} | null;

export function partnerRideHref(eventId: string): string {
  return `/portal/events/${encodeURIComponent(eventId)}/partner-ride`;
}

export function riderName(rider: Pick<RideRider, "name">, index: number) {
  return rider.name ?? `Rider ${index + 1}`;
}

/** Requested or reported: holding seats nobody has confirmed the money for. */
export function isAwaitingPayment(
  booking: Pick<StaffRideBooking, "status">,
): boolean {
  return (
    booking.status === "requested" || booking.status === "payment_reported"
  );
}

export function waiversDone(booking: Pick<StaffRideBooking, "riders">): number {
  return booking.riders.filter((rider) => rider.waiverCompletedAt).length;
}

/** How many riders on a paid booking still owe a waiver. */
export function waiversOutstanding(
  booking: Pick<StaffRideBooking, "status" | "riders" | "needsWaiver">,
): number {
  return booking.needsWaiver && booking.status === "confirmed"
    ? booking.riders.length - waiversDone(booking)
    : 0;
}

/** Where the refund on a booking stands; `set_ride_refund()`'s outcomes. */
export type RideRefund = "due" | "refunded" | "kept";

type RefundFields = Pick<
  StaffRideBooking,
  "status" | "confirmedAt" | "refundedAt" | "refundKeptAt"
>;

/** Null unless it was cancelled after its payment was confirmed. */
export function rideRefund(booking: RefundFields): RideRefund | null {
  if (booking.status !== "cancelled" || booking.confirmedAt === null) {
    return null;
  }
  if (booking.refundedAt !== null) return "refunded";
  return booking.refundKeptAt !== null ? "kept" : "due";
}

/** Cancelled after its payment was confirmed, and not settled either way. */
export function isRefundDue(booking: RefundFields): boolean {
  return rideRefund(booking) === "due";
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export const RIDE_FILTERS = [
  {
    key: "to-check",
    label: "To check",
    matches: (booking: StaffRideBooking) =>
      booking.status === "payment_reported",
  },
  {
    key: "unpaid",
    label: "Unpaid",
    matches: (booking: StaffRideBooking) => booking.status === "requested",
  },
  {
    key: "past-deadline",
    label: "Past deadline",
    matches: (booking: StaffRideBooking) => booking.pastDeadline,
  },
  {
    key: "waiver",
    label: "Waiver outstanding",
    matches: (booking: StaffRideBooking) => waiversOutstanding(booking) > 0,
  },
  {
    key: "details",
    label: "Details missing",
    matches: (booking: StaffRideBooking) => booking.detailsMissing,
  },
  { key: "refund", label: "Refund due", matches: isRefundDue },
] as const;

export type RideFilter = (typeof RIDE_FILTERS)[number]["key"];

export function parseRideFilter(raw: string | null): RideFilter | null {
  return RIDE_FILTERS.find((filter) => filter.key === raw)?.key ?? null;
}

/** Whether any rider lacks something the guest list needs. */
export function hasIncompleteRiders(
  booking: Pick<StaffRideBooking, "status" | "riders">,
  stops: readonly RideStop[],
): boolean {
  return (
    booking.status !== "cancelled" &&
    booking.riders.some((rider) => riderIsIncomplete(rider, stops))
  );
}

/** `stop` for the riders with none chosen, in a URL and in the counts. */
export const NO_STOP = "none";

/**
 * `query` matches the registrant or a rider; `stop` keeps live bookings with somebody at it.
 */
export function filterRideBookings(
  bookings: readonly StaffRideBooking[],
  filter: RideFilter | null,
  query = "",
  stop: string | null = null,
): StaffRideBooking[] {
  const matches = RIDE_FILTERS.find((row) => row.key === filter)?.matches;
  const needle = query.trim().toLowerCase();
  return bookings.filter(
    (booking) =>
      (!matches || matches(booking)) &&
      (!stop ||
        (booking.status !== "cancelled" &&
          booking.riders.some((rider) => (rider.stop ?? NO_STOP) === stop))) &&
      (!needle ||
        [booking.name, ...booking.riders.map((rider) => rider.name ?? "")].some(
          (text) => text.toLowerCase().includes(needle),
        )),
  );
}

// ---------------------------------------------------------------------------
// Figures and words
// ---------------------------------------------------------------------------

export function rideFigures(ride: NonNullable<EventRide>) {
  const live = ride.bookings.filter(
    (booking) => booking.status !== "cancelled",
  );
  const seatsOf = (rows: readonly StaffRideBooking[]) =>
    rows.reduce((sum, booking) => sum + booking.seats, 0);
  const held = seatsOf(live);
  return {
    total: ride.seats,
    /** Every live booking, confirmed ones included. */
    held,
    confirmed: seatsOf(live.filter((row) => row.status === "confirmed")),
    /** Never below zero: staff may lower the seats under what is held. */
    left: Math.max(ride.seats - held, 0),
    toCheck: live.filter((row) => row.status === "payment_reported").length,
    waiversOutstanding: live.reduce(
      (sum, booking) => sum + waiversOutstanding(booking),
      0,
    ),
    refundsDue: ride.bookings.filter(isRefundDue).length,
  };
}

export type RideStopCount = {
  /** The stop's key, or NO_STOP. */
  key: string;
  label: string;
  /** Null for the riders with no stop. */
  stop: RideStop | null;
  confirmed: number;
  /** Holding a seat that isn't paid for yet. */
  unconfirmed: number;
};

/**
 * How many people to expect at each stop (#2015), in the ride's order. Nobody
 * without a stop is left out: they get a line of their own while there are any.
 */
export function rideStopCounts(
  ride: Pick<NonNullable<EventRide>, "stops" | "bookings">,
): RideStopCount[] {
  if (ride.stops.length === 0) return [];
  const riders = ride.bookings
    .filter((booking) => booking.status !== "cancelled")
    .flatMap((booking) =>
      booking.riders.map((rider) => ({
        stop: ride.stops.some(({ key }) => key === rider.stop)
          ? rider.stop
          : NO_STOP,
        confirmed: booking.status === "confirmed",
      })),
    );
  const count = (key: string, label: string, stop: RideStop | null) => {
    const here = riders.filter((rider) => rider.stop === key);
    const confirmed = here.filter((rider) => rider.confirmed).length;
    return {
      key,
      label,
      stop,
      confirmed,
      unconfirmed: here.length - confirmed,
    };
  };
  const unplaced = count(NO_STOP, "No stop chosen", null);
  return [
    ...ride.stops.map((stop) => count(stop.key, stop.label, stop)),
    ...(unplaced.confirmed + unplaced.unconfirmed > 0 ? [unplaced] : []),
  ];
}

/** Each shown beside "Cancelled", which it implies. */
const REFUND_STATUS: Record<RideRefund, { label: string; tone: StatusTone }> = {
  due: { label: "Refund due", tone: "danger" },
  refunded: { label: "Refunded", tone: "neutral" },
  kept: { label: "Payment kept", tone: "neutral" },
};

export function rideStatus(booking: RefundFields): {
  label: string;
  tone: StatusTone;
} {
  switch (booking.status) {
    case "requested":
      return { label: "Unpaid", tone: "neutral" };
    case "payment_reported":
      return { label: "To check", tone: "warning" };
    case "confirmed":
      return { label: "Confirmed", tone: "success" };
    case "cancelled": {
      const refund = rideRefund(booking);
      return refund
        ? REFUND_STATUS[refund]
        : { label: "Cancelled", tone: "neutral" };
    }
  }
}

/**
 * Each registration's booking: its live one, or else a cancelled one that
 * still owes a refund. One simply given up is no ride at all.
 */
export function rideBookingsByRegistration(
  ride: NonNullable<EventRide>,
): Map<string, StaffRideBooking> {
  const byId = new Map<string, StaffRideBooking>();
  for (const booking of ride.bookings) {
    if (booking.status !== "cancelled") {
      byId.set(booking.registrationId, booking);
    } else if (isRefundDue(booking) && !byId.has(booking.registrationId)) {
      byId.set(booking.registrationId, booking);
    }
  }
  return byId;
}

/** "2 seats · Confirmed · 1 of 2 waivers", for the registrants surfaces. */
export function rideLine(booking: StaffRideBooking | null): string {
  if (!booking) return "No ride";
  return [
    `${booking.seats} ${booking.seats === 1 ? "seat" : "seats"}`,
    ...(rideRefund(booking) ? ["Cancelled"] : []),
    rideStatus(booking).label,
    ...(booking.needsWaiver && booking.status === "confirmed"
      ? [`${waiversDone(booking)} of ${booking.riders.length} waivers`]
      : []),
  ].join(" · ");
}

// ---------------------------------------------------------------------------
// The writes' refusals
// ---------------------------------------------------------------------------

/** The #2005 and #2006 functions' exceptions, and create_ride_booking()'s, for staff. */
export const RIDE_BOOKING_ERRORS: Record<string, string> = {
  PERMISSION_DENIED: "You don't have permission to manage this event's ride.",
  RIDE_BOOKING_NOT_FOUND:
    "That booking no longer exists. Reload the page and try again.",
  RIDE_NOT_OFFERED: "This event no longer offers a partner ride.",
  RIDE_CANCELLED:
    "Those seats have already been released. Add a new booking if they still want to ride.",
  RIDE_CONFIRMED:
    "This booking's payment is confirmed. Cancel the ride instead, or undo the confirmation if it was a mistake.",
  RIDE_NOT_CONFIRMED: "This booking's payment isn't confirmed.",
  RIDE_NO_REFUND: "This booking has no payment to refund.",
  RIDE_REFUND_SETTLED:
    "Somebody has already settled this refund. Reload the page to see how.",
  EVENT_NOT_FOUND: "This event no longer exists.",
  REGISTRANT_NOT_FOUND: "That registration is no longer on this event.",
  REGISTRANT_CANCELLED: "That registration has been cancelled.",
  RIDE_SEATS_INVALID:
    "Choose at least one seat, and no more than the registration's party size.",
  ...RIDER_ERROR_MESSAGES,
  RIDE_WAIVER_NOT_STAFF:
    "This ride doesn't use the company's waiver, so there's nothing to mark. Reload the page.",
  RIDE_RIDER_HAS_WAIVER:
    "That rider's waiver is marked done. If somebody else is riding instead, untick it before changing the name.",
  RIDE_PAYMENT_METHOD_INVALID: "Choose how they'll pay.",
  RIDE_ALREADY_BOOKED: "That registrant already has seats on this ride.",
  RIDE_FULL: "There aren't enough seats left for that many riders.",
};

/** What became of an email a booking action tried to send. */
export type RideEmailOutcome =
  | "sent"
  | "failed"
  | "email_off"
  | "no_address"
  /** Already gone: this booking's, or a resend within the same minute. */
  | "already_sent";

/** After a confirmation or a new booking: what the registrant was sent. */
export function rideEmailReceipt(
  outcome: RideEmailOutcome,
  what:
    | "The waiver instructions"
    | "The payment instructions"
    | "The confirmation"
    | "The request for details",
): string {
  const verb = what.endsWith("instructions") ? "were" : "was";
  switch (outcome) {
    case "sent":
      return `${what} ${verb} emailed.`;
    case "failed":
      return `${what} could not be emailed. Nothing was sent.`;
    case "email_off":
      return "Nothing was sent: outbound email is switched off for this organization.";
    case "no_address":
      return "Nothing was sent: this registration has no email address.";
    case "already_sent":
      return `${what} ${verb} already emailed, so nothing was sent this time.`;
  }
}

/** What became of the links to the organization's own waiver (#2015). */
export function waiverLinksReceipt({
  sent,
  failed,
}: {
  sent: number;
  failed: number;
}): string {
  if (failed > 0) {
    return "Some riders' waiver links could not be emailed. Use Resend instructions to try again.";
  }
  return sent > 0
    ? `${sent} ${sent === 1 ? "rider was" : "riders were"} emailed a link to accept your waiver.`
    : "No waiver links were sent. Check the Waivers accepted column for anybody still to accept.";
}
