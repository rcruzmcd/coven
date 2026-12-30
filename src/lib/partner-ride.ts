/**
 * An event's partner ride (#2003): transportation arranged with an outside
 * company, paid to the organization, with the company's own waiver to
 * complete once the payment is confirmed. Separate from Carpools (#1649).
 */
import {
  parseRideWaiverSource,
  RIDE_WAIVER_SOURCES,
  type RideWaiverSource,
} from "@/lib/ride-waiver";
import type { PaymentMethod } from "@/lib/payment-methods";
import {
  RIDE_STOPS_INVALID_MESSAGE,
  validateRideStops,
  type RideStop,
} from "@/lib/ride-riders";

/** `event_partner_rides`' checks, mirrored for the form. */
export const RIDE_COMPANY_MAX_LENGTH = 120;
export const RIDE_DETAILS_MAX_LENGTH = 1000;
export const RIDE_WAIVER_INSTRUCTIONS_MAX_LENGTH = 2000;
export const RIDE_SEATS_MAX = 1000;
export const RIDE_PRICE_MAX = 99_999_999.99;

/** The saved ride, as the event page loads it. */
export type PartnerRide = {
  company_name: string;
  pickup_details: string | null;
  return_details: string | null;
  price_per_seat: number;
  seats: number;
  /** Null: until the event starts. */
  payment_deadline: string | null;
  payment_methods: string[];
  waiver_url: string | null;
  waiver_instructions: string | null;
  /** #2015. Read through parseRideStops(). */
  stops: unknown;
  /** #2015. Read through parseRideWaiverSource(). */
  waiver_source: string;
};

export const PARTNER_RIDE_COLUMNS =
  "company_name, pickup_details, return_details, price_per_seat, seats, payment_deadline, payment_methods, waiver_url, waiver_instructions, stops, waiver_source";

/** The tenant's methods this ride takes; one removed from the list is dropped. */
export function offeredRideMethods(
  ride: Pick<PartnerRide, "payment_methods">,
  tenantMethods: readonly PaymentMethod[],
): PaymentMethod[] {
  return tenantMethods.filter((method) =>
    ride.payment_methods.includes(method.key),
  );
}

/**
 * What still keeps the ride from working, for staff: without a payment method
 * create_ride_booking() refuses every request, and without the waiver it says
 * it needs a confirmed rider has nothing to complete.
 */
export function partnerRideGaps(
  ride: PartnerRide,
  tenantMethods: readonly PaymentMethod[],
  /** organization_waiver_in_force(). */
  ownWaiverInForce: boolean,
): string[] {
  const gaps: string[] = [];
  if (offeredRideMethods(ride, tenantMethods).length === 0) {
    gaps.push(
      "Choose at least one payment method. Seats can't be requested until then.",
    );
  }
  const source = parseRideWaiverSource(ride.waiver_source);
  if (source === "organization" && !ownWaiverInForce) {
    gaps.push(
      "Publish your participant waiver under Website, Legal documents, before confirming payments. Riders have nothing to accept until then.",
    );
  }
  if (source === "company" && !ride.waiver_url) {
    gaps.push("Add the company's waiver link before confirming payments.");
  }
  return gaps;
}

/** A typed price in dollars and cents, or null when it is not one. */
export function parseRidePrice(raw: string): number | null {
  const trimmed = raw.trim().replace(/[$,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const price = Number(trimmed);
  return price > 0 && price <= RIDE_PRICE_MAX ? price : null;
}

export type PartnerRideForm = {
  companyName: string;
  pickupDetails: string;
  returnDetails: string;
  pricePerSeat: number;
  seats: number;
  paymentDeadline: string | null;
  paymentMethods: string[];
  waiverUrl: string;
  waiverInstructions: string;
  stops: RideStop[];
  waiverSource: RideWaiverSource;
};

/** save_event_partner_ride()'s refusals, also said by the parser below. */
export const PARTNER_RIDE_ERRORS = {
  PERMISSION_DENIED: "You don't have permission to change this event's ride.",
  EVENT_NOT_FOUND: "This event no longer exists.",
  RIDE_DISABLED:
    "Turn on Offer a partner ride on the Registration card before saving its settings.",
  RIDE_COMPANY_REQUIRED: "Enter the company's name.",
  RIDE_TEXT_TOO_LONG: "One of these is too long. Shorten it and try again.",
  RIDE_PRICE_INVALID: "Enter the price per seat as an amount, such as 45.",
  RIDE_SEATS_INVALID: `Seats must be a whole number from 1 to ${RIDE_SEATS_MAX}.`,
  RIDE_DEADLINE_AFTER_START:
    "The payment deadline must be on or before the event's start.",
  RIDE_WAIVER_URL_INVALID:
    "The waiver link must be a web address starting with https://.",
  RIDE_PAYMENT_METHOD_INVALID:
    "One of those payment methods is no longer offered. Reload the page and choose again.",
  RIDE_STOPS_INVALID: RIDE_STOPS_INVALID_MESSAGE,
  RIDE_WAIVER_SOURCE_INVALID: "Choose whose waiver riders complete.",
  RIDE_STOP_IN_USE:
    "Riders are booked at a stop you removed. Move them to another stop first.",
} as const;

export function parsePartnerRideForm(
  formData: FormData,
): { data: PartnerRideForm } | { error: string } {
  const text = (name: string) => String(formData.get(name) ?? "").trim();

  const companyName = text("companyName");
  if (!companyName) return { error: PARTNER_RIDE_ERRORS.RIDE_COMPANY_REQUIRED };
  const pickupDetails = text("pickupDetails");
  const returnDetails = text("returnDetails");
  const waiverInstructions = text("waiverInstructions");
  if (
    companyName.length > RIDE_COMPANY_MAX_LENGTH ||
    pickupDetails.length > RIDE_DETAILS_MAX_LENGTH ||
    returnDetails.length > RIDE_DETAILS_MAX_LENGTH ||
    waiverInstructions.length > RIDE_WAIVER_INSTRUCTIONS_MAX_LENGTH
  ) {
    return { error: PARTNER_RIDE_ERRORS.RIDE_TEXT_TOO_LONG };
  }

  const pricePerSeat = parseRidePrice(text("pricePerSeat"));
  if (pricePerSeat === null) {
    return { error: PARTNER_RIDE_ERRORS.RIDE_PRICE_INVALID };
  }
  const seatsRaw = text("seats");
  const seats = Number(seatsRaw);
  if (!/^\d+$/.test(seatsRaw) || seats < 1 || seats > RIDE_SEATS_MAX) {
    return { error: PARTNER_RIDE_ERRORS.RIDE_SEATS_INVALID };
  }

  const deadlineRaw = text("paymentDeadline");
  const deadline = deadlineRaw ? Date.parse(deadlineRaw) : null;
  if (deadline !== null && Number.isNaN(deadline)) {
    return { error: "Enter a valid payment deadline." };
  }

  const stops = validateRideStops(text("stops"));
  if ("error" in stops) return stops;

  const waiverSource = RIDE_WAIVER_SOURCES.find(
    ({ key }) => key === (text("waiverSource") || "company"),
  )?.key;
  if (!waiverSource) {
    return { error: PARTNER_RIDE_ERRORS.RIDE_WAIVER_SOURCE_INVALID };
  }

  return {
    data: {
      companyName,
      pickupDetails,
      returnDetails,
      pricePerSeat,
      seats,
      paymentDeadline:
        deadline === null ? null : new Date(deadline).toISOString(),
      paymentMethods: formData.getAll("paymentMethods").map(String),
      waiverUrl: text("waiverUrl"),
      waiverInstructions,
      stops: stops.data,
      waiverSource,
    },
  };
}
