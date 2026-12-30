/**
 * A registrant's side of an event's partner ride (#2004): what is on offer,
 * the seats they ask for, and their booking. Shared by both registration
 * forms, the "Your ride" card and the emails, so all of them say the same
 * thing. The staff side is `@/lib/partner-ride` (#2003).
 *
 * `create_ride_booking()` is the authority on every rule here; the checks in
 * this module only let a form say what is wrong before the round trip.
 */
import { formatCurrency } from "@/lib/format";
import { parsePaymentMethods, type PaymentMethod } from "@/lib/payment-methods";
import {
  EMPTY_RIDER,
  parseRideStops,
  RIDER_ERROR_MESSAGES,
  ridersError,
  ridersFrom,
  rideStopText,
  type RiderDetails,
  type RideStop,
} from "@/lib/ride-riders";
import {
  parseRideWaiverSource,
  type RideWaiverSource,
} from "@/lib/ride-waiver";
import { DATE_TIME_WITH_ZONE, formatDateTimeInZone } from "@/lib/time";

export const RIDE_CARD_HEADING = "Your ride";

/** The Site Content slot shown wherever the ride is offered or booked. */
export const PARTNER_RIDE_NOTICE_KEY = "events.partner_ride_notice";

/** Shown beside the carpool cost notice, which says who carpool money goes to. */
export const RIDE_SEPARATE_FROM_CARPOOL =
  "This ride isn't a carpool. What you pay for it is separate from any carpool costs.";

/** `ride_offer()`: what somebody deciding on the ride is told. */
export type RideOffer = {
  companyName: string;
  pickupDetails: string | null;
  returnDetails: string | null;
  /** #2015. Empty where riders aren't asked for one. */
  stops: RideStop[];
  /** Whose waiver riders will be asked for (#2015). */
  waiverSource: RideWaiverSource;
  /** False on an event of 18 and over. */
  minorsAllowed: boolean;
  pricePerSeat: number;
  seatsLeft: number;
  /** ISO. The event's start where staff set none. */
  paymentDeadline: string;
  deadlinePassed: boolean;
  /** events.timezone, which every date here is shown in. */
  timeZone: string;
  paymentMethods: PaymentMethod[];
};

export type RideBookingStatus =
  "requested" | "payment_reported" | "confirmed" | "cancelled";

/** `ride_booking_card()`. The waiver is null unless the booking is confirmed. */
export type RideBooking = {
  status: RideBookingStatus;
  companyName: string;
  pickupDetails: string | null;
  returnDetails: string | null;
  stops: RideStop[];
  waiverSource: RideWaiverSource;
  minorsAllowed: boolean;
  /** Past it, a stop already chosen is staff's to change (#2015). */
  deadlinePassed: boolean;
  /** The event has begun: riders can't be changed any more. */
  started: boolean;
  seats: number;
  amount: number;
  paymentDeadline: string;
  referenceCode: string;
  paymentMethod: PaymentMethod;
  riders: {
    name: string | null;
    /** Null on a booking made before these were asked (#2015). */
    email: string | null;
    phone: string | null;
    /** A stop's key. */
    stop: string | null;
    waiverCompleted: boolean;
  }[];
  waiverUrl: string | null;
  waiverInstructions: string | null;
};

/** `registrant_ride()`: everything the card needs. */
export type RegistrantRide = {
  booking: RideBooking | null;
  offer: RideOffer | null;
  partySize: number;
  timeZone: string;
};

const STATUSES: readonly string[] = [
  "requested",
  "payment_reported",
  "confirmed",
  "cancelled",
];

function record(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** One offer off the wire, or null for anything that is not one. */
export function toRideOffer(raw: unknown): RideOffer | null {
  const row = record(raw);
  const companyName = text(row?.company_name);
  const paymentDeadline = text(row?.payment_deadline);
  if (!row || !companyName || !paymentDeadline) return null;
  return {
    companyName,
    pickupDetails: text(row.pickup_details),
    returnDetails: text(row.return_details),
    stops: parseRideStops(row.stops),
    waiverSource: parseRideWaiverSource(row.waiver_source),
    minorsAllowed: row.minors_allowed === true,
    pricePerSeat: Number(row.price_per_seat),
    seatsLeft: Number(row.seats_left) || 0,
    paymentDeadline,
    deadlinePassed: row.deadline_passed === true,
    timeZone: text(row.time_zone) ?? "UTC",
    paymentMethods: parsePaymentMethods(row.payment_methods),
  };
}

export function toRideBooking(raw: unknown): RideBooking | null {
  const row = record(raw);
  const companyName = text(row?.company_name);
  const status = text(row?.status);
  const method = record(row?.payment_method);
  if (!row || !companyName || !status || !STATUSES.includes(status)) {
    return null;
  }
  return {
    status: status as RideBookingStatus,
    companyName,
    pickupDetails: text(row.pickup_details),
    returnDetails: text(row.return_details),
    stops: parseRideStops(row.stops),
    waiverSource: parseRideWaiverSource(row.waiver_source),
    minorsAllowed: row.minors_allowed === true,
    deadlinePassed: row.deadline_passed === true,
    started: row.started === true,
    seats: Number(row.seats),
    amount: Number(row.amount),
    paymentDeadline: String(row.payment_deadline),
    referenceCode: String(row.reference_code),
    paymentMethod: {
      key: text(method?.key) ?? "",
      label: text(method?.label) ?? "",
      handle: text(method?.handle) ?? "",
      instructions: text(method?.instructions) ?? "",
    },
    riders: (Array.isArray(row.riders) ? row.riders : []).map((rider) => ({
      name: text(record(rider)?.name),
      email: text(record(rider)?.email),
      phone: text(record(rider)?.phone),
      stop: text(record(rider)?.stop),
      waiverCompleted: record(rider)?.waiver_completed === true,
    })),
    waiverUrl: text(row.waiver_url),
    waiverInstructions: text(row.waiver_instructions),
  };
}

/** `my_ride_booking()` or `ride_booking_by_token()`. */
export function toRegistrantRide(raw: unknown): RegistrantRide | null {
  const row = record(raw);
  if (!row) return null;
  const booking = toRideBooking(row.booking);
  const offer = toRideOffer(row.offer);
  if (!booking && !offer) return null;
  return {
    booking,
    offer,
    partySize: Number(row.party_size) || 1,
    timeZone: text(row.time_zone) ?? "UTC",
  };
}

/** Why no seats can be asked for, or null while they can. */
export function rideClosedReason(
  offer: Pick<RideOffer, "deadlinePassed" | "seatsLeft">,
): string | null {
  if (offer.deadlinePassed) {
    return "The deadline for this ride has passed, so seats can't be requested any more.";
  }
  if (offer.seatsLeft < 1) return "This ride is full.";
  return null;
}

/** An instant in the event's own zone, named (#1057). */
export function formatRideDeadline(iso: string, timeZone: string): string {
  return formatDateTimeInZone(iso, timeZone, DATE_TIME_WITH_ZONE, "en-US");
}

export function seatsText(seats: number): string {
  return `${seats} ${seats === 1 ? "seat" : "seats"}`;
}

// ---------------------------------------------------------------------------
// Asking for seats
// ---------------------------------------------------------------------------

/** What the form holds. Null, wherever a draft may be, is "no ride". */
export type RideDraft = {
  /** As typed, so an emptied field stays empty. */
  seats: string;
  /** One per seat; longer while seats go down and up again. */
  riders: RiderDetails[];
  paymentMethod: string;
};

export type RideRequest = {
  seats: number;
  riders: RiderDetails[];
  paymentMethod: string;
};

/** The most seats a party may ask for: itself, or what is left. */
export function maxRideSeats(offer: RideOffer, partySize: number): number {
  const party = Number.isInteger(partySize) && partySize > 0 ? partySize : 1;
  return Math.min(party, offer.seatsLeft);
}

/** One seat, for whoever is registering, and the only method if there is one. */
export function newRideDraft(
  offer: RideOffer,
  rider: Partial<RiderDetails> = {},
): RideDraft {
  return {
    seats: "1",
    riders: [
      {
        ...EMPTY_RIDER,
        ...rider,
        stop: offer.stops.length === 1 ? offer.stops[0].key : "",
      },
    ],
    paymentMethod:
      offer.paymentMethods.length === 1 ? offer.paymentMethods[0].key : "",
  };
}

/** How many riders to ask about; none while the number is not one. */
export function rideDraftSeats(draft: RideDraft, max: number): number {
  const seats = Number(draft.seats);
  return Number.isInteger(seats) && seats > 0 ? Math.min(seats, max) : 0;
}

export function rideRequestFrom(draft: RideDraft): RideRequest {
  const seats = Number(draft.seats);
  const count = Number.isInteger(seats) && seats > 0 ? seats : 0;
  return {
    seats: count,
    riders: ridersFrom(draft.riders, count),
    paymentMethod: draft.paymentMethod,
  };
}

export const PARTNER_RIDE_REQUEST_ERROR_MESSAGES: Record<string, string> = {
  RIDE_NOT_OFFERED: "This event no longer offers the ride.",
  RIDE_DEADLINE_PASSED:
    "The deadline for this ride has just passed. You can still register without it.",
  RIDE_FULL:
    "There aren't enough seats left on the ride for that many people. Ask for fewer, or register without it.",
  RIDE_SEATS_INVALID:
    "Choose at least one ride seat, and no more than the number attending.",
  ...RIDER_ERROR_MESSAGES,
  RIDE_PAYMENT_METHOD_INVALID: "Choose how you'll pay for the ride.",
};

/** Codes the registration form shows on "Getting there", where the ride is asked. */
export const PARTNER_RIDE_REQUEST_ERROR_CODES = Object.keys(
  PARTNER_RIDE_REQUEST_ERROR_MESSAGES,
);

/** What is wrong with a request, before it is sent. */
export function rideRequestError(
  request: RideRequest,
  offer: RideOffer,
  partySize: number,
): string | null {
  const messages = PARTNER_RIDE_REQUEST_ERROR_MESSAGES;
  if (request.seats < 1 || request.seats > partySize) {
    return messages.RIDE_SEATS_INVALID;
  }
  if (request.seats > offer.seatsLeft) return messages.RIDE_FULL;
  const riderProblem = ridersError(request.riders, offer.stops);
  if (riderProblem) return riderProblem;
  if (
    !offer.paymentMethods.some((method) => method.key === request.paymentMethod)
  ) {
    return messages.RIDE_PAYMENT_METHOD_INVALID;
  }
  return null;
}

const RIDE_FIELDS = {
  seats: "rideSeats",
  riders: "rideRiders",
  paymentMethod: "ridePaymentMethod",
} as const;

export function setRideFields(formData: FormData, request: RideRequest) {
  formData.set(RIDE_FIELDS.seats, String(request.seats));
  formData.set(RIDE_FIELDS.riders, JSON.stringify(request.riders));
  formData.set(RIDE_FIELDS.paymentMethod, request.paymentMethod);
}

/** Never undefined: no riders is for the RPC to refuse, not to read as names only. */
function parseRiders(raw: unknown): RiderDetails[] {
  try {
    const riders: unknown = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(riders) ? riders : [];
  } catch {
    return [];
  }
}

/**
 * The registration RPCs' ride arguments. All undefined when no ride was asked
 * for, which leaves their defaults; a malformed number is sent as 0, for the
 * RPC to refuse rather than for a ride to be silently dropped.
 */
export function rideRpcParams(formData: FormData): {
  p_ride_seats?: number;
  p_ride_riders?: RiderDetails[];
  p_ride_payment_method?: string;
} {
  const raw = formData.get(RIDE_FIELDS.seats);
  if (raw === null) return {};
  const seats = Number(raw);
  return {
    p_ride_seats: Number.isInteger(seats) ? seats : 0,
    p_ride_riders: parseRiders(formData.get(RIDE_FIELDS.riders)),
    p_ride_payment_method: String(
      formData.get(RIDE_FIELDS.paymentMethod) ?? "",
    ),
  };
}

// ---------------------------------------------------------------------------
// Saying it back
// ---------------------------------------------------------------------------

export type RideLine = { label: string; value: string };

/** What a payer needs, in the order every surface shows it. */
export function ridePaymentLines(payment: {
  amount: number;
  method: Pick<PaymentMethod, "label" | "handle">;
  /** Null before the booking exists, when there is none to give. */
  referenceCode: string | null;
  deadline: string;
  timeZone: string;
}): RideLine[] {
  const { method, referenceCode } = payment;
  return [
    { label: "Amount due", value: formatCurrency(payment.amount) },
    {
      label: "Pay with",
      value: method.handle ? `${method.label}: ${method.handle}` : method.label,
    },
    ...(referenceCode
      ? [{ label: "Reference code", value: referenceCode }]
      : []),
    {
      label: "Pay by",
      value: formatRideDeadline(payment.deadline, payment.timeZone),
    },
  ];
}

/** The ride itself: company, where it leaves from, who is on it. */
export function rideBookingLines(
  booking: RideBooking,
  timeZone: string,
): RideLine[] {
  const names = booking.riders.flatMap((rider) =>
    rider.name ? [rider.name] : [],
  );
  return [
    { label: "Company", value: booking.companyName },
    ...(booking.pickupDetails
      ? [{ label: "Pickup", value: booking.pickupDetails }]
      : []),
    ...(booking.returnDetails
      ? [{ label: "Return", value: booking.returnDetails }]
      : []),
    {
      label: "Seats",
      value: [String(booking.seats), names.join(", ")]
        .filter(Boolean)
        .join(" — "),
    },
    ...rideStopLines(booking, timeZone),
  ];
}

/** #2015. One line where everybody shares a stop, or else one per rider. */
function rideStopLines(booking: RideBooking, timeZone: string): RideLine[] {
  const chosen = booking.riders.flatMap((rider, index) => {
    const stop = booking.stops.find(({ key }) => key === rider.stop);
    return stop
      ? [{ who: rider.name ?? `Rider ${index + 1}`, key: stop.key, stop }]
      : [];
  });
  if (chosen.length === 0) return [];
  const shared =
    chosen.length === booking.riders.length &&
    chosen.every(({ key }) => key === chosen[0].key);
  return [
    {
      label: "Stop, both ways",
      value: shared
        ? rideStopText(chosen[0].stop, timeZone)
        : chosen
            .map(
              ({ who, stop }) =>
                `${who}: ${rideStopText(stop, timeZone).replaceAll("\n", ", ")}`,
            )
            .join("\n"),
    },
  ];
}

/** Where the booking stands, in one sentence. */
export function rideStatusText(
  status: RideBookingStatus,
  orgName: string,
): string {
  switch (status) {
    case "requested":
      return `Your seats are held but not confirmed. They're confirmed once ${orgName} receives your payment.`;
    case "payment_reported":
      return `We're checking your payment. Your seats are confirmed once ${orgName} has received it.`;
    case "confirmed":
      return "Your payment was received and your seats are confirmed.";
    case "cancelled":
      return "Your ride was cancelled. You're still registered for the event.";
  }
}
