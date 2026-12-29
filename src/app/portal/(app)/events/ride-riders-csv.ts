/**
 * "Download riders (CSV)" (#2005), for the ride company, as a pure function so
 * what lands in the file can be tested without a database.
 *
 * One row per rider holding a seat: their name, where the booking stands and
 * whether staff have marked their waiver done. The file is made to be handed
 * to an outside company, so the registrant's email and phone follow Download
 * answers' consent rule (#1501): the columns exist only where the event has a
 * `shares_contact` question, and are filled only on the rows that ticked it.
 * Amounts, payment methods and reference codes are the organization's own and
 * are never in it.
 */
import {
  rideStatus,
  riderName,
  type StaffRideBooking,
} from "@/lib/partner-ride-bookings";
import {
  csvField,
  registrantAnswersCsvFilename,
  sharesContact,
  type AnswersCsvQuestion,
  type AnswersCsvRegistration,
} from "./registrant-answers-csv";

export type RideCsvRegistration = AnswersCsvRegistration & { id: string };

export function rideRidersCsv(
  bookings: readonly StaffRideBooking[],
  questions: readonly AnswersCsvQuestion[],
  registrations: readonly RideCsvRegistration[],
): string {
  const withContact = questions.some((question) => question.shares_contact);
  const byId = new Map(registrations.map((row) => [row.id, row]));
  const header = [
    "Rider",
    "Booking status",
    "Waiver done",
    // The registrant's, not each rider's: a party gives one of each.
    ...(withContact ? ["Contact email", "Contact phone"] : []),
  ];

  const rows = bookings
    .filter((booking) => booking.status !== "cancelled")
    .flatMap((booking) => {
      const registration = byId.get(booking.registrationId);
      const shares =
        withContact &&
        registration !== undefined &&
        sharesContact(questions, registration);
      return booking.riders.map((rider, index) => [
        riderName(rider, index),
        rideStatus(booking).label,
        rider.waiverCompletedAt ? "Yes" : "No",
        ...(withContact
          ? [
              shares ? registration?.email || null : null,
              shares ? registration?.phone || null : null,
            ]
          : []),
      ]);
    });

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
