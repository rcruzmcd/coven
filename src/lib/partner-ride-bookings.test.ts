import { describe, expect, test } from "bun:test";
import {
  filterRideBookings,
  parseRideFilter,
  RIDE_FILTERS,
  rideBookingsByRegistration,
  rideEmailReceipt,
  rideFigures,
  rideLine,
  type EventRide,
  type StaffRideBooking,
} from "./partner-ride-bookings";

function booking(
  id: string,
  extra: Partial<StaffRideBooking> = {},
): StaffRideBooking {
  return {
    id,
    registrationId: `reg-${id}`,
    name: `Registrant ${id}`,
    hasEmail: true,
    seats: 1,
    amount: 45,
    paymentMethod: "Venmo",
    referenceCode: `RIDE-${id.toUpperCase()}`,
    status: "requested",
    requestedAt: "2026-12-01T00:00:00Z",
    paymentReportedAt: null,
    confirmedAt: null,
    confirmedByName: null,
    instructionsSentAt: null,
    lastRemindedAt: null,
    refundedAt: null,
    refundKeptAt: null,
    refundSettledByName: null,
    pastDeadline: false,
    riders: [
      {
        id: `${id}-1`,
        name: "Ana",
        waiverCompletedAt: null,
        waiverMarkedByName: null,
      },
    ],
    ...extra,
  };
}

const NOW = "2026-12-02T00:00:00Z";
const done = {
  id: "d",
  name: "Ben",
  waiverCompletedAt: NOW,
  waiverMarkedByName: null,
};
const owing = { ...done, id: "o", name: "Cy", waiverCompletedAt: null };

const bookings = [
  booking("unpaid"),
  booking("late", { pastDeadline: true }),
  booking("reported", { status: "payment_reported", paymentReportedAt: NOW }),
  booking("owing", {
    status: "confirmed",
    confirmedAt: NOW,
    seats: 2,
    riders: [done, owing],
  }),
  booking("done", { status: "confirmed", confirmedAt: NOW, riders: [done] }),
  booking("gone", { status: "cancelled" }),
  booking("refund", { status: "cancelled", confirmedAt: NOW, seats: 4 }),
  booking("refunded", {
    status: "cancelled",
    confirmedAt: NOW,
    refundedAt: NOW,
  }),
  booking("kept", {
    status: "cancelled",
    confirmedAt: NOW,
    refundKeptAt: NOW,
  }),
];
const ride: NonNullable<EventRide> = {
  companyName: "Snow Bus Co",
  seats: 10,
  pricePerSeat: 45,
  paymentDeadline: NOW,
  paymentMethods: [],
  hasWaiver: true,
  bookings,
};

describe("filters", () => {
  test("each returns the bookings it names", () => {
    const shown = Object.fromEntries(
      RIDE_FILTERS.map(({ key }) => [
        key,
        filterRideBookings(bookings, key).map((row) => row.id),
      ]),
    );
    expect(shown).toEqual({
      "to-check": ["reported"],
      unpaid: ["unpaid", "late"],
      "past-deadline": ["late"],
      waiver: ["owing"],
      refund: ["refund"],
    });
  });

  test("none shows everything, and the search narrows a filter", () => {
    expect(filterRideBookings(bookings, null)).toHaveLength(bookings.length);
    // A payment arrives with only its reference code to go by.
    expect(
      filterRideBookings(bookings, null, " ride-reported ").map((r) => r.id),
    ).toEqual(["reported"]);
    expect(filterRideBookings(bookings, null, "cy").map((r) => r.id)).toEqual([
      "owing",
    ]);
    expect(filterRideBookings(bookings, "unpaid", "late")).toHaveLength(1);
  });

  test("an unknown one in the URL is none", () => {
    expect(parseRideFilter("refund")).toBe("refund");
    expect(parseRideFilter("nonsense")).toBeNull();
    expect(parseRideFilter(null)).toBeNull();
  });
});

test("figures leave out cancelled bookings and never go below zero", () => {
  expect(rideFigures(ride)).toEqual({
    total: 10,
    held: 6,
    confirmed: 3,
    left: 4,
    toCheck: 1,
    waiversOutstanding: 1,
    refundsDue: 1,
  });
  expect(rideFigures({ ...ride, seats: 2 }).left).toBe(0);
});

test("a registration's line is its live booking, else a refund it is owed", () => {
  const again = booking("again", { registrationId: "reg-refund" });
  const byId = rideBookingsByRegistration({
    ...ride,
    bookings: [again, ...bookings],
  });
  expect(byId.get("reg-refund")?.id).toBe("again");
  expect(byId.has("reg-gone")).toBe(false);
  expect(rideLine(byId.get("reg-owing") ?? null)).toBe(
    "2 seats · Confirmed · 1 of 2 waivers",
  );
  expect(rideLine(byId.get("reg-unpaid") ?? null)).toBe("1 seat · Unpaid");
  expect(rideLine(bookings.find((row) => row.id === "refund")!)).toBe(
    "4 seats · Cancelled · Refund due",
  );
  expect(rideLine(null)).toBe("No ride");
});

test("only a sent email is reported as sent", () => {
  for (const outcome of ["failed", "email_off", "no_address"] as const) {
    expect(rideEmailReceipt(outcome, "The waiver instructions")).toContain(
      "Nothing was sent",
    );
  }
  expect(rideEmailReceipt("sent", "The waiver instructions")).toBe(
    "The waiver instructions were emailed.",
  );
});
