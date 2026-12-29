import { describe, expect, test } from "bun:test";
import type { StaffRideBooking } from "@/lib/partner-ride-bookings";
import {
  rideRidersCsv,
  rideRidersCsvFilename,
  type RideCsvRegistration,
} from "./ride-riders-csv";

function booking(
  registrationId: string,
  status: StaffRideBooking["status"],
  riders: [name: string | null, waiver: boolean][],
): StaffRideBooking {
  return {
    id: `booking-${registrationId}`,
    registrationId,
    name: "Booker",
    hasEmail: true,
    seats: riders.length,
    amount: 45,
    paymentMethod: "Venmo",
    referenceCode: "RIDE-SECRET",
    status,
    requestedAt: "2026-12-01T00:00:00Z",
    paymentReportedAt: null,
    confirmedAt: status === "confirmed" ? "2026-12-02T00:00:00Z" : null,
    confirmedByName: null,
    instructionsSentAt: null,
    lastRemindedAt: null,
    refundedAt: null,
    refundKeptAt: null,
    refundSettledByName: null,
    pastDeadline: false,
    riders: riders.map(([name, waiver], index) => ({
      id: `${registrationId}-${index}`,
      name,
      waiverCompletedAt: waiver ? "2026-12-03T00:00:00Z" : null,
      waiverMarkedByName: null,
    })),
  };
}

function registration(id: string, shares: boolean | null): RideCsvRegistration {
  return {
    id,
    name: "Booker",
    party_size: 2,
    email: `${id}@example.test`,
    phone: "555-0100",
    instagram_handle: null,
    answers:
      shares === null
        ? []
        : [{ question_id: "consent", answer_text: "", value: shares }],
  };
}

const bookings = [
  booking("yes", "confirmed", [
    ["Ana", true],
    ["=Ben", false],
  ]),
  booking("no", "requested", [["Cy", false]]),
  booking("unasked", "payment_reported", [["Di", false]]),
  booking("left", "cancelled", [["Eve", false]]),
];
const registrations = [
  registration("yes", true),
  registration("no", false),
  registration("unasked", null),
  registration("left", true),
];

describe("rideRidersCsv", () => {
  test("a row per rider with a seat, and no contact details without a consent question", () => {
    const csv = rideRidersCsv(bookings, [], registrations);
    expect(csv.split("\r\n")).toEqual([
      "Rider,Booking status,Waiver done",
      "Ana,Confirmed,Yes",
      "'=Ben,Confirmed,No",
      "Cy,Unpaid,No",
      "Di,To check,No",
      "",
    ]);
    expect(csv).not.toContain("example.test");
    expect(csv).not.toContain("RIDE-SECRET");
  });

  test("email and phone only on the rows that ticked it", () => {
    const lines = rideRidersCsv(
      bookings,
      [{ id: "consent", prompt: "Share my contact", shares_contact: true }],
      registrations,
    ).split("\r\n");
    expect(lines.slice(0, 5)).toEqual([
      "Rider,Booking status,Waiver done,Contact email,Contact phone",
      "Ana,Confirmed,Yes,yes@example.test,555-0100",
      "'=Ben,Confirmed,No,yes@example.test,555-0100",
      "Cy,Unpaid,No,,",
      "Di,To check,No,,",
    ]);
  });
});

test("rideRidersCsvFilename", () => {
  expect(rideRidersCsvFilename("Spring Social!", "2026-10-01")).toBe(
    "spring-social-riders-2026-10-01.csv",
  );
});
