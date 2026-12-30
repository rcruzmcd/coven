import { describe, expect, test } from "bun:test";
import type { StaffRideBooking } from "@/lib/partner-ride-bookings";
import { rideRidersCsv, rideRidersCsvFilename } from "./ride-riders-csv";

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
    detailsMissing: false,
    needsWaiver: true,
    riders: riders.map(([name, waiver], index) => ({
      id: `${registrationId}-${index}`,
      name,
      email: name && `${name}@example.test`,
      phone: name && "212-555-0100",
      stop: index === 0 ? "bk" : null,
      waiverCompletedAt: waiver ? "2026-12-03T00:00:00Z" : null,
      waiverMarkedByName: null,
      waiverGuardianName: null,
      waiverLinkSentAt: null,
    })),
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
describe("rideRidersCsv", () => {
  test("a row per rider with a seat, with their own details", () => {
    const csv = rideRidersCsv({
      bookings,
      stops: [],
      waiverSource: "company",
    });
    expect(csv.split("\r\n")).toEqual([
      "Rider,Email,Phone,Booking status,Waiver done",
      "Ana,Ana@example.test,212-555-0100,Confirmed,Yes",
      "'=Ben,'=Ben@example.test,212-555-0100,Confirmed,No",
      "Cy,Cy@example.test,212-555-0100,Unpaid,No",
      "Di,Di@example.test,212-555-0100,To check,No",
      "",
    ]);
    expect(csv).not.toContain("RIDE-SECRET");
  });

  test("names each rider's stop where the ride has any, and no waiver where it needs none", () => {
    const stops = [
      { key: "bk", label: "Brooklyn", address: null, departsAt: null },
    ];
    const lines = rideRidersCsv({
      bookings,
      stops,
      waiverSource: "none",
    }).split("\r\n");
    expect(lines[0]).toBe("Rider,Email,Phone,Stop,Booking status");
    expect(lines[1]).toContain(",Brooklyn,Confirmed");
    expect(lines[2]).toContain(",,Confirmed");
  });
});

test("rideRidersCsvFilename", () => {
  expect(rideRidersCsvFilename("Spring Social!", "2026-10-01")).toBe(
    "spring-social-riders-2026-10-01.csv",
  );
});
