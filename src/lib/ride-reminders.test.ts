import { describe, expect, test } from "bun:test";
import type { StaffRideBooking } from "@/lib/partner-ride-bookings";
import {
  describeRideReminders,
  MAX_RIDE_REMINDER_RECIPIENTS,
  resolveRideReminders,
  rideReminderBlocked,
} from "./ride-reminders";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const hoursAgo = (hours: number) =>
  new Date(NOW - hours * 60 * 60 * 1000).toISOString();

function booking(
  id: string,
  status: StaffRideBooking["status"],
  extra: Partial<StaffRideBooking> = {},
): StaffRideBooking {
  return {
    id,
    registrationId: `reg-${id}`,
    name: id,
    hasEmail: true,
    seats: 1,
    amount: 45,
    paymentMethod: "Venmo",
    status,
    requestedAt: hoursAgo(100),
    paymentReportedAt: null,
    confirmedAt: status === "confirmed" ? hoursAgo(50) : null,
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
        id: `rider-${id}`,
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

const done = {
  id: "done",
  name: "Ben",
  email: "r@example.test",
  phone: "212 555 0100",
  stop: null,
  waiverCompletedAt: hoursAgo(1),
  waiverMarkedByName: null,
  waiverGuardianName: null,
  waiverLinkSentAt: null,
};
const ids = (rows: StaffRideBooking[]) => rows.map((row) => row.id);
const resolve = (
  rows: StaffRideBooking[],
  group: "payment" | "waiver" | "details" = "payment",
  includeRecent = false,
) => resolveRideReminders(rows, group, { includeRecent, now: NOW });

describe("resolveRideReminders", () => {
  test("each group reaches only the bookings it describes", () => {
    const rows = [
      booking("unpaid", "requested"),
      booking("reported", "payment_reported"),
      booking("owing", "confirmed"),
      booking("done", "confirmed", { riders: [done] }),
      booking("gone", "cancelled"),
      booking("refund", "cancelled", { confirmedAt: hoursAgo(50) }),
    ];
    expect(ids(resolve(rows).recipients)).toEqual(["unpaid"]);
    expect(ids(resolve(rows, "waiver").recipients)).toEqual(["owing"]);
  });

  test("missing details are asked for whether or not the ride is paid", () => {
    const rows = [
      booking("unpaid", "requested", { detailsMissing: true }),
      booking("paid", "confirmed", { detailsMissing: true }),
      booking("complete", "confirmed"),
    ];
    expect(ids(resolve(rows, "details").recipients)).toEqual([
      "unpaid",
      "paid",
    ]);
  });

  test("leaves out anyone reminded in the last 24 hours unless included", () => {
    const rows = [
      booking("today", "requested", { lastRemindedAt: hoursAgo(23) }),
      booking("yesterday", "requested", { lastRemindedAt: hoursAgo(24) }),
    ];
    const resolved = resolve(rows);
    expect(ids(resolved.recipients)).toEqual(["yesterday"]);
    expect(resolved.recentlyReminded).toBe(1);
    expect(ids(resolve(rows, "payment", true).recipients)).toEqual([
      "today",
      "yesterday",
    ]);
  });

  test("counts those with no address, and those past the cap", () => {
    const rows = [
      booking("mute", "requested", { hasEmail: false }),
      ...Array.from({ length: MAX_RIDE_REMINDER_RECIPIENTS + 2 }, (_, index) =>
        booking(String(index), "requested"),
      ),
    ];
    const resolved = resolve(rows);
    expect(resolved.recipients).toHaveLength(MAX_RIDE_REMINDER_RECIPIENTS);
    expect(resolved).toMatchObject({ overCap: 2, withoutAddress: 1 });
    expect(describeRideReminders(resolved)).toBe(
      "This will email 50 registrants; 2 more can be reminded in another send, since one reaches at most 50; 1 has no email address.",
    );
  });
});

test("waivers can't be reminded about until the ride has one saved", () => {
  expect(
    rideReminderBlocked(
      { hasWaiver: false, waiverSource: "company" },
      "waiver",
    ),
  ).not.toBeNull();
  expect(
    rideReminderBlocked(
      { hasWaiver: false, waiverSource: "company" },
      "payment",
    ),
  ).toBeNull();
  expect(
    rideReminderBlocked({ hasWaiver: true, waiverSource: "company" }, "waiver"),
  ).toBeNull();
});

test("no waiver reminder for a ride without one, or with ours unpublished (#2015)", () => {
  const blocked = (waiverSource: "organization" | "none", hasWaiver: boolean) =>
    rideReminderBlocked({ waiverSource, hasWaiver }, "waiver");
  expect(blocked("none", false)).toContain("doesn't need");
  expect(blocked("organization", false)).toContain("Publish");
  expect(blocked("organization", true)).toBeNull();
});
