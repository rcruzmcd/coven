import { describe, expect, test } from "bun:test";
import {
  filterRideBookings,
  hasIncompleteRiders,
  NO_STOP,
  rideStopCounts,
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
    detailsMissing: false,
    needsWaiver: true,
    riders: [
      {
        id: `${id}-1`,
        name: "Ana",
        email: "r@example.test",
        phone: "212 555 0100",
        stop: null,
        waiverCompletedAt: null,
        waiverMarkedByName: null,
        waiverGuardianName: null,
        waiverLinkSentAt: null,
      },
    ],
    ...extra,
  };
}

const NOW = "2026-12-02T00:00:00Z";
const done = {
  id: "d",
  name: "Ben",
  email: "r@example.test",
  phone: "212 555 0100",
  stop: null,
  waiverCompletedAt: NOW,
  waiverMarkedByName: null,
  waiverGuardianName: null,
  waiverLinkSentAt: null,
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
  waiverSource: "company",
  minorsAllowed: false,
  stops: [],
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
      details: [],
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

describe("stops (#2015)", () => {
  const stop = (key: string, label: string) => ({
    key,
    label,
    address: null,
    departsAt: null,
  });
  const at = (key: string | null) => ({ ...owing, stop: key });
  const stops = [stop("bk", "Brooklyn"), stop("usq", "Union Square")];
  const rows = [
    booking("paid", { status: "confirmed", riders: [at("bk"), at("usq")] }),
    booking("held", { riders: [at("bk")] }),
    booking("old", { riders: [at(null)] }),
    booking("left", { status: "cancelled", riders: [at("bk")] }),
  ];

  test("counts everybody holding a seat, at a stop or with none", () => {
    expect(
      rideStopCounts({ stops, bookings: rows }).map((row) => [
        row.key,
        row.confirmed,
        row.unconfirmed,
      ]),
    ).toEqual([
      ["bk", 1, 1],
      ["usq", 1, 0],
      [NO_STOP, 0, 1],
    ]);
    expect(rideStopCounts({ stops: [], bookings: rows })).toEqual([]);
  });

  test("filters to the live bookings at one", () => {
    const shown = (key: string) =>
      filterRideBookings(rows, null, "", key).map((row) => row.id);
    expect(shown("bk")).toEqual(["paid", "held"]);
    expect(shown(NO_STOP)).toEqual(["old"]);
  });

  test("a live rider without a stop or an email is incomplete", () => {
    expect(hasIncompleteRiders(rows[0], stops)).toBe(false);
    expect(hasIncompleteRiders(rows[2], stops)).toBe(true);
    expect(hasIncompleteRiders(rows[2], [])).toBe(false);
    expect(
      hasIncompleteRiders(
        booking("x", { riders: [{ ...owing, email: null }] }),
        [],
      ),
    ).toBe(true);
    expect(hasIncompleteRiders(rows[3], [stop("x", "X")])).toBe(false);
  });
});

test("a ride that asks for no waiver has none outstanding (#2015)", () => {
  const free = bookings.map((row) => ({ ...row, needsWaiver: false }));
  expect(filterRideBookings(free, "waiver")).toEqual([]);
  expect(rideFigures({ ...ride, bookings: free }).waiversOutstanding).toBe(0);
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
