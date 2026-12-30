/**
 * "Download riders (CSV)" (#2005), the ride company's guest list, as a pure
 * function so what lands in the file can be tested without a database.
 *
 * One row per rider holding a seat, with their own name, email, phone and stop
 * (#2015). Riders are told the company gets these where they enter them, so no
 * `shares_contact` question is needed. Amounts, payment methods and reference
 * codes are the organization's own and are never in it.
 */
import {
  rideStatus,
  riderName,
  type EventRide,
} from "@/lib/partner-ride-bookings";
import {
  csvField,
  registrantAnswersCsvFilename,
} from "./registrant-answers-csv";

export function rideRidersCsv(
  ride: Pick<NonNullable<EventRide>, "bookings" | "stops" | "waiverSource">,
): string {
  const withStops = ride.stops.length > 0;
  const withWaiver = ride.waiverSource !== "none";
  const header = [
    "Rider",
    "Email",
    "Phone",
    ...(withStops ? ["Stop"] : []),
    "Booking status",
    ...(withWaiver ? ["Waiver done"] : []),
  ];

  const rows = ride.bookings
    .filter((booking) => booking.status !== "cancelled")
    .flatMap((booking) =>
      booking.riders.map((rider, index) => [
        riderName(rider, index),
        rider.email,
        rider.phone,
        ...(withStops
          ? [ride.stops.find(({ key }) => key === rider.stop)?.label ?? null]
          : []),
        rideStatus(booking).label,
        ...(withWaiver ? [rider.waiverCompletedAt ? "Yes" : "No"] : []),
      ]),
    );

  return [header, ...rows]
    .map((row) => row.map(csvField).join(","))
    .join("\r\n")
    .concat("\r\n");
}

/** `spring-social-riders-2026-10-01.csv`. */
export function rideRidersCsvFilename(eventName: string, date: string): string {
  return registrantAnswersCsvFilename(eventName, date).replace(
    /-answers-(\d{4}-\d{2}-\d{2})\.csv$/,
    "-riders-$1.csv",
  );
}
