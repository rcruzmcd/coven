// Integration test (#2006): partner ride payments as event revenue, and the
// refunds a cancelled one owes, against a real local stack. Requires
// `bun run db:start && bun run db:reset` first; run via
// `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SEEDED_USERS,
  adminClient,
  anonClient,
  createPublishedEvent,
  seededTenantId,
  serviceRoleClient,
  signInAs,
  tenantToday,
  uniqueEmail,
} from "../../../../../test/integration-setup";
import {
  summarizeByEvent,
  toFinanceReportData,
} from "../finance/reports/summary";

mock.module("next/cache", () => ({ revalidatePath: mock(() => {}) }));
mock.module("@/lib/request-origin", () => ({
  getRequestOrigin: async () => "http://localhost:3000",
}));

let currentSupabase: SupabaseClient = adminClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));

const { cancelPaidRideAction, setRideRefundAction } =
  await import("./partner-ride-actions");
const { getEventReportAction } = await import("./report-data-actions");
const { listEventRevenueAction } = await import("../finance/revenue/actions");
const { loadEventRide } = await import("@/lib/portal/event-ride");

const service = serviceRoleClient();
const today = tenantToday();
let tenantId: string;
const cleanups: (() => Promise<void>)[] = [];

/** An event whose ride has one confirmed payment of $90 for two seats. */
async function paidRide({ isTest = false } = {}) {
  const event = await createPublishedEvent();
  cleanups.push(event.cleanup);
  const must = async (
    query: PromiseLike<{ data: unknown; error: unknown }>,
  ) => {
    const { data, error } = await query;
    if (error) throw error;
    return data as { id: string };
  };
  await must(
    service
      .from("events")
      .update({ partner_ride_enabled: true })
      .eq("id", event.id),
  );
  await must(
    service.from("event_partner_rides").insert({
      tenant_id: tenantId,
      event_id: event.id,
      company_name: "Snow Bus Co",
      price_per_seat: 45,
      seats: 2,
    }),
  );
  const registration = await must(
    service
      .from("event_registrations")
      .insert({
        tenant_id: tenantId,
        event_id: event.id,
        name: "Ride Registrant",
        email: uniqueEmail("ride-revenue"),
        party_size: 2,
        is_test: isTest,
      })
      .select("id")
      .single(),
  );
  const booking = await must(
    service
      .from("event_ride_bookings")
      .insert({
        tenant_id: tenantId,
        event_id: event.id,
        registration_id: registration.id,
        seats: 2,
        unit_price: 45,
        payment_method: "venmo",
        reference_code: `RIDE-${crypto.randomUUID().slice(0, 8)}`,
      })
      .select("id")
      .single(),
  );
  await must(
    adminClient.rpc("confirm_ride_booking", { p_booking_id: booking.id }),
  );
  return {
    eventId: event.id as string,
    registrationId: registration.id,
    bookingId: booking.id,
  };
}

/** The event's income on Financial Reports for a period. */
async function financeIncome(eventId: string, from = today, to = today) {
  const { data, error } = await adminClient.rpc("get_finance_report_data", {
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
  const report = toFinanceReportData(data);
  return (
    summarizeByEvent([], [], [], [], [], report.partner_ride).find(
      (row) => row.eventId === eventId,
    )?.income ?? 0
  );
}

/** The Revenue card's line, once it agrees with both reports. */
async function rideIncome(eventId: string) {
  currentSupabase = adminClient;
  const card = await listEventRevenueAction(eventId);
  if ("error" in card) throw new Error(card.error);
  const results = await getEventReportAction(eventId);
  if ("error" in results) throw new Error(results.error);
  const total = card.partnerRide?.total ?? 0;
  expect(results.data.live.money?.income).toBe(total);
  expect(await financeIncome(eventId)).toBe(total);
  return card.partnerRide;
}

beforeAll(async () => {
  tenantId = await seededTenantId();
});

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

describe("ride income", () => {
  test("follows a payment through cancelling, keeping and refunding it", async () => {
    const { eventId, bookingId } = await paidRide();
    const target = { eventId, bookingId };
    const settle = (outcome: "due" | "refunded" | "kept") =>
      setRideRefundAction({ ...target, outcome });
    const paid = { total: 90, payments: 1, refundsDue: 0, refundsDueAmount: 0 };
    expect(await rideIncome(eventId)).toEqual(paid);
    // Nothing is owed on a ride that is still going.
    expect(await settle("refunded")).toHaveProperty("error.code", "conflict");

    expect(await cancelPaidRideAction(target)).toEqual({ success: true });
    const held = await service.rpc("ride_seats_held", {
      p_tenant_id: tenantId,
      p_event_id: eventId,
    });
    expect(held.data).toBe(0);
    expect(await rideIncome(eventId)).toEqual({
      ...paid,
      refundsDue: 1,
      refundsDueAmount: 90,
    });

    expect(await settle("kept")).toEqual({ success: true });
    expect(await rideIncome(eventId)).toEqual(paid);
    // Settled one way, it isn't quietly settled the other.
    expect(await settle("refunded")).toHaveProperty("error.code", "conflict");

    await settle("due");
    expect(await settle("refunded")).toEqual({ success: true });
    expect(await rideIncome(eventId)).toEqual({ ...paid, total: 0 });
    const ride = await loadEventRide(adminClient, eventId);
    expect(ride?.bookings[0].refundedAt).not.toBeNull();
    expect(ride?.bookings[0].refundSettledByName).toBeTruthy();
  });

  test("a later refund leaves the month of the payment alone", async () => {
    const { eventId, bookingId } = await paidRide();
    // 7pm on 31 March in Denver, which UTC calls 1 April.
    await service
      .from("event_ride_bookings")
      .update({ confirmed_at: "2026-04-01T01:00:00Z" })
      .eq("id", bookingId);
    await cancelPaidRideAction({ eventId, bookingId });
    await setRideRefundAction({ eventId, bookingId, outcome: "refunded" });
    expect(await financeIncome(eventId, "2026-03-01", "2026-03-31")).toBe(90);
    expect(await financeIncome(eventId, "2026-04-01", "2026-04-30")).toBe(0);
    expect(await financeIncome(eventId)).toBe(-90);
  });

  test("cancelling the registration owes a refund, and undoing it doesn't restore the ride", async () => {
    const { eventId, registrationId } = await paidRide();
    for (const change of [
      {
        cancelled_at: new Date().toISOString(),
        cancellation_reason: "not_attending",
      },
      { cancelled_at: null, cancellation_reason: null },
    ]) {
      const { error } = await service
        .from("event_registrations")
        .update(change)
        .eq("id", registrationId);
      expect(error).toBeNull();
      expect(await rideIncome(eventId)).toMatchObject({
        total: 90,
        refundsDue: 1,
      });
    }
  });

  test("outlives the rider's names and the ride's switch", async () => {
    const { eventId, registrationId, bookingId } = await paidRide();
    // What run_retention_purge() leaves of an anonymized registration.
    await service
      .from("event_ride_booking_riders")
      .update({ name: null })
      .eq("booking_id", bookingId);
    await service
      .from("event_registrations")
      .update({ name: "Anonymized", email: "", person_id: null })
      .eq("id", registrationId);
    await service
      .from("events")
      .update({ partner_ride_enabled: false })
      .eq("id", eventId);
    expect((await rideIncome(eventId))?.total).toBe(90);
  });

  test("a test registration's payment is not income", async () => {
    const { eventId } = await paidRide({ isTest: true });
    expect(await rideIncome(eventId)).toBeNull();
  });
});

test("finance reads the total, and only event staff settle refunds", async () => {
  const { eventId, bookingId } = await paidRide();
  const finance = await signInAs(SEEDED_USERS.finance);
  const { data } = await finance
    .rpc("event_ride_income", { p_event_id: eventId })
    .single<{ total: number }>();
  expect(Number(data?.total)).toBe(90);

  const volunteer = await signInAs(SEEDED_USERS.volunteer);
  const none = await volunteer.rpc("event_ride_income", {
    p_event_id: eventId,
  });
  expect(none.data).toEqual([]);

  for (const client of [volunteer, anonClient()]) {
    for (const [fn, args] of [
      ["cancel_paid_ride_booking", { p_booking_id: bookingId }],
      ["set_ride_refund", { p_booking_id: bookingId, p_outcome: "kept" }],
    ] as const) {
      const { error } = await client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
    }
  }
  const internal = await adminClient.rpc("ride_income_rows", {
    p_tenant_id: tenantId,
  });
  expect(internal.error?.code).toBe("42501");
});
