/**
 * Who is riding and where they board (#2015): the details the ride company's
 * guest list needs, and the stops a partner ride makes. Shared by the
 * registration forms, the "Your ride" card and the staff list.
 *
 * `ride_riders_from()` and `ride_stops_from()` are the authorities; the checks
 * here only let a form say what is wrong before the round trip.
 */
import { DATE_TIME_WITH_ZONE, formatDateTimeInZone } from "@/lib/time";

export const RIDER_NAME_MAX_LENGTH = 120;
export const RIDER_EMAIL_MAX_LENGTH = 254;
export const RIDER_PHONE_MAX_LENGTH = 40;
export const MAX_RIDE_STOPS = 10;
export const STOP_LABEL_MAX_LENGTH = 80;
export const STOP_ADDRESS_MAX_LENGTH = 200;

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,49}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** One place the ride picks up and drops off. */
export type RideStop = {
  /** Made once and stored on riders, so a rename keeps its people. */
  key: string;
  label: string;
  address: string | null;
  /** ISO, or null where staff gave no time. */
  departsAt: string | null;
};

/** A rider as typed. `stop` is a stop's key, or "" for none chosen. */
export type RiderDetails = {
  name: string;
  email: string;
  phone: string;
  stop: string;
};

export const EMPTY_RIDER: RiderDetails = {
  name: "",
  email: "",
  phone: "",
  stop: "",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Tolerant: a malformed stop is dropped rather than failing the whole read. */
export function parseRideStops(raw: unknown): RideStop[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const key = text(row.key);
    const label = text(row.label);
    if (!KEY_PATTERN.test(key) || !label) return [];
    return [
      {
        key,
        label,
        address: text(row.address) || null,
        departsAt: text(row.departs_at) || null,
      },
    ];
  });
}

/** "Union Square · Jan 10, 2027, 6:00 AM EST", in the event's own zone. */
export function rideStopLabel(stop: RideStop, timeZone: string): string {
  return stop.departsAt
    ? `${stop.label} · ${formatDateTimeInZone(stop.departsAt, timeZone, DATE_TIME_WITH_ZONE, "en-US")}`
    : stop.label;
}

/** The same with its address, for somebody finding their way there. */
export function rideStopText(stop: RideStop, timeZone: string): string {
  return [rideStopLabel(stop, timeZone), stop.address]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// Riders
// ---------------------------------------------------------------------------

/**
 * The first `seats` riders, trimmed. Somebody who hasn't chosen a stop goes
 * from the first rider's: a party mostly travels together.
 */
export function ridersFrom(
  riders: readonly RiderDetails[],
  seats: number,
): RiderDetails[] {
  return Array.from({ length: seats }, (_, index) => {
    const rider = riders[index] ?? EMPTY_RIDER;
    return {
      name: rider.name.trim(),
      email: rider.email.trim(),
      phone: rider.phone.trim(),
      stop: rider.stop || (riders[0]?.stop ?? ""),
    };
  });
}

export const RIDER_ERROR_MESSAGES = {
  RIDE_RIDERS_INVALID: "Enter a full name for each person taking the ride.",
  RIDE_RIDER_EMAIL_INVALID:
    "Enter a valid email address for each person taking the ride.",
  RIDE_RIDER_PHONE_INVALID:
    "Enter a phone number, with its area code, for each person taking the ride.",
  RIDE_STOP_INVALID: "Choose a stop for each person taking the ride.",
} as const;

/** The first thing wrong with these riders, or null. */
export function ridersError(
  riders: readonly RiderDetails[],
  stops: readonly RideStop[],
): string | null {
  const messages = RIDER_ERROR_MESSAGES;
  for (const rider of riders) {
    if (!rider.name || rider.name.length > RIDER_NAME_MAX_LENGTH) {
      return messages.RIDE_RIDERS_INVALID;
    }
    if (
      !EMAIL_PATTERN.test(rider.email) ||
      rider.email.length > RIDER_EMAIL_MAX_LENGTH
    ) {
      return messages.RIDE_RIDER_EMAIL_INVALID;
    }
    if (
      rider.phone.replace(/\D/g, "").length < 7 ||
      rider.phone.length > RIDER_PHONE_MAX_LENGTH
    ) {
      return messages.RIDE_RIDER_PHONE_INVALID;
    }
    if (stops.length > 0 && !stops.some((stop) => stop.key === rider.stop)) {
      return messages.RIDE_STOP_INVALID;
    }
  }
  return null;
}

/** A saved rider, ready to edit. */
export function riderDraft(rider: {
  name: string | null;
  email: string | null;
  phone: string | null;
  stop: string | null;
}): RiderDetails {
  return {
    name: rider.name ?? "",
    email: rider.email ?? "",
    phone: rider.phone ?? "",
    stop: rider.stop ?? "",
  };
}

/** What a saved rider still lacks: a booking may predate these questions. */
export function riderIsIncomplete(
  rider: {
    name: string | null;
    email: string | null;
    phone: string | null;
    stop: string | null;
  },
  stops: readonly RideStop[],
): boolean {
  return (
    !rider.name ||
    !rider.email ||
    !rider.phone ||
    (stops.length > 0 && !stops.some((stop) => stop.key === rider.stop))
  );
}

// ---------------------------------------------------------------------------
// The stops staff type
// ---------------------------------------------------------------------------

export const RIDE_STOPS_INVALID_MESSAGE = `List up to ${MAX_RIDE_STOPS} stops, each with a name and a valid time if you give one.`;

function newStopKey(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "stop";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

/** The settings form's stops, checked, with a key made for each new one. */
export function validateRideStops(
  raw: string,
): { data: RideStop[] } | { error: string } {
  const invalid = { error: RIDE_STOPS_INVALID_MESSAGE };
  let entries: unknown;
  try {
    entries = JSON.parse(raw || "[]");
  } catch {
    return invalid;
  }
  if (!Array.isArray(entries) || entries.length > MAX_RIDE_STOPS) {
    return invalid;
  }
  const rows = entries.map((entry) => (entry ?? {}) as Record<string, unknown>);
  const taken = new Set(rows.map((row) => text(row.key)).filter(Boolean));
  const stops: RideStop[] = [];
  for (const row of rows) {
    const label = text(row.label);
    const address = text(row.address);
    const departsAt = text(row.departsAt);
    if (
      !label ||
      label.length > STOP_LABEL_MAX_LENGTH ||
      address.length > STOP_ADDRESS_MAX_LENGTH ||
      (departsAt && Number.isNaN(Date.parse(departsAt)))
    ) {
      return invalid;
    }
    const key = text(row.key) || newStopKey(label, taken);
    taken.add(key);
    stops.push({
      key,
      label,
      address: address || null,
      departsAt: departsAt ? new Date(departsAt).toISOString() : null,
    });
  }
  return { data: stops };
}

/** `event_partner_rides.stops`' own shape. */
export function rideStopsToJson(stops: readonly RideStop[]) {
  return stops.map(({ key, label, address, departsAt }) => ({
    key,
    label,
    address,
    departs_at: departsAt,
  }));
}
