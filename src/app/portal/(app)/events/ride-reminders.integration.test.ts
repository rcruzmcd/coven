// Integration test (#2007): staff's partner ride reminders and the ride section
// of the event reminder, against a real local stack.
// Requires `bun run db:start && bun run db:reset` first; run via
// `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parsePaymentMethods } from "@/lib/payment-methods";
import {
  SEEDED_USERS,
  adminClient,
  anonClient,
  createPublishedEvent,
  seededTenantId,
  serviceRoleClient,
  signInAs,
  uniqueEmail,
} from "../../../../../test/integration-setup";

mock.module("next/cache", () => ({ revalidatePath: mock(() => {}) }));
mock.module("@/lib/request-origin", () => ({
  getRequestOrigin: async () => "http://localhost:3000",
}));
const NextServer = await import("next/server");
let deferred: Promise<void>[] = [];
mock.module("next/server", () => ({
  ...NextServer,
  after: (task: () => Promise<void>) => {
    deferred.push(task());
  },
}));

let currentSupabase: SupabaseClient = adminClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));

let sendOk = true;
const sent: { to: string; subject: string; text: string }[] = [];
mock.module("@/lib/email/send", () => ({
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    if (!sendOk) return { ok: false, error: "provider down" };
    sent.push(email);
    return { ok: true, id: crypto.randomUUID() };
  },
}));

const {
  confirmRidePaymentAction,
  sendRideRemindersAction,
  setRiderWaiverAction,
  updateEventPartnerRideAction,
  updateRidePaymentMethodsAction,
} = await import("./partner-ride-actions");
const { loadEventRide } = await import("@/lib/portal/event-ride");
const { reminderTenantContext, sendEventReminder } =
  await import("@/lib/notifications/event-reminders");

const service = serviceRoleClient();
const run = crypto.randomUUID().slice(0, 8);
const WAIVER_URL = `https://bus.example/reminder-waiver-${run}`;
let tenantId: string;
const cleanups: (() => Promise<void>)[] = [];

async function rideEvent() {
  const event = await createPublishedEvent({ name: `Ride reminders ${run}` });
  cleanups.push(event.cleanup);
  const { error } = await adminClient
    .from("events")
    .update({ partner_ride_enabled: true })
    .eq("id", event.id);
  if (error) throw error;
  const form = new FormData();
  for (const [key, value] of Object.entries({
    companyName: "Snow Bus Co",
    pickupDetails: "Union Square, 6 AM",
    pricePerSeat: "45",
    seats: "20",
    paymentMethods: "venmo",
    waiverUrl: WAIVER_URL,
    waiverInstructions: "",
    paymentDeadline: "",
  })) {
    form.set(key, value);
  }
  expect(await updateEventPartnerRideAction(event.id, form)).toEqual({
    success: true,
  });
  return event.id as string;
}

async function registration(eventId: string) {
  const { data, error } = await service
    .from("event_registrations")
    .insert({
      tenant_id: tenantId,
      event_id: eventId,
      name: "Ride Registrant",
      email: uniqueEmail(`ride-reminder-${run}`),
      party_size: 2,
    })
    .select("id, email")
    .single();
  if (error) throw error;
  return data as { id: string; email: string };
}

async function booked(eventId: string) {
  const who = await registration(eventId);
  const { data, error } = await service.rpc("create_ride_booking", {
    p_tenant_id: tenantId,
    p_event_id: eventId,
    p_registration_id: who.id,
    p_seats: 1,
    p_rider_names: ["Ana"],
    p_payment_method: "venmo",
  });
  if (error) throw error;
  return { ...who, bookingId: data as string };
}

const remind = async (
  eventId: string,
  group: "payment" | "waiver" | "details",
  includeRecent = false,
) => {
  const result = await sendRideRemindersAction({
    eventId,
    batchId: crypto.randomUUID(),
    group,
    includeRecent,
  });
  await Promise.all(deferred);
  deferred = [];
  return result;
};

const remindersTo = (email: string) =>
  sent.filter(
    (row) => row.to === email && row.subject.startsWith("Reminder: "),
  );

async function remindedAt(eventId: string, bookingId: string) {
  const ride = await loadEventRide(adminClient, eventId);
  return ride!.bookings.find((row) => row.id === bookingId)!.lastRemindedAt;
}

beforeAll(async () => {
  tenantId = await seededTenantId();
  const { data } = await adminClient.rpc("ride_payment_methods");
  const before = parsePaymentMethods(data);
  cleanups.push(async () => {
    currentSupabase = adminClient;
    await updateRidePaymentMethodsAction(before);
  });
  await updateRidePaymentMethodsAction([
    { key: "venmo", label: "Venmo", handle: "@org", instructions: "" },
  ]);
});

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

describe("sendRideRemindersAction", () => {
  test("each group reaches only its own bookings, with a working link", async () => {
    const eventId = await rideEvent();
    const unpaid = await booked(eventId);
    const reported = await booked(eventId);
    const owing = await booked(eventId);
    const done = await booked(eventId);
    await service
      .from("event_ride_bookings")
      .update({
        status: "payment_reported",
        payment_reported_at: new Date().toISOString(),
      })
      .eq("id", reported.bookingId);
    for (const { bookingId } of [owing, done]) {
      await confirmRidePaymentAction({ eventId, bookingId });
    }
    const ride = await loadEventRide(adminClient, eventId);
    await setRiderWaiverAction({
      eventId,
      riderId: ride!.bookings.find((row) => row.id === done.bookingId)!
        .riders[0].id,
      done: true,
    });

    expect(await remind(eventId, "payment")).toEqual({
      success: true,
      recipients: 1,
    });
    expect(await remind(eventId, "waiver")).toEqual({
      success: true,
      recipients: 1,
    });
    expect(remindersTo(unpaid.email)).toHaveLength(1);
    expect(remindersTo(unpaid.email)[0].text).toContain("Amount due: $45.00");
    expect(remindersTo(unpaid.email)[0].text).not.toContain(WAIVER_URL);
    expect(remindersTo(owing.email)).toHaveLength(1);
    expect(remindersTo(owing.email)[0].text).toContain(WAIVER_URL);
    for (const { email } of [reported, done]) {
      expect(remindersTo(email)).toHaveLength(0);
    }

    const { data: link } = await service
      .from("event_registration_answer_requests")
      .select("source")
      .eq("registration_id", unpaid.id)
      .single();
    expect(link?.source).toBe("reminder");
    expect(remindersTo(unpaid.email)[0].text).toContain("/answers?t=");
    const { data: history } = await adminClient
      .from("outbound_messages")
      .select("kind, status, body")
      .eq("record_id", unpaid.id);
    expect(history).toEqual([
      { kind: "partner_ride_reminder", status: "sent", body: "" },
    ]);
  });

  test("details are asked for paid or not, and not once the event has started", async () => {
    const eventId = await rideEvent();
    // Booked by name alone, so each lacks an email and a phone.
    const unpaid = await booked(eventId);
    const paid = await booked(eventId);
    await confirmRidePaymentAction({ eventId, bookingId: paid.bookingId });
    expect(await remind(eventId, "details")).toEqual({
      success: true,
      recipients: 2,
    });
    for (const { email } of [unpaid, paid]) {
      const asked = sent.filter(
        (row) => row.to === email && row.subject.includes("riders' details"),
      );
      expect(asked).toHaveLength(1);
      expect(asked[0].text).toContain("/answers?t=");
    }

    const { error } = await service
      .from("events")
      .update({
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .eq("id", eventId);
    expect(error).toBeNull();
    expect(await remind(eventId, "details", true)).toHaveProperty(
      "error.code",
      "conflict",
    );
  });

  test("nobody is reminded twice in a day by default, even at once", async () => {
    const eventId = await rideEvent();
    const { email, bookingId } = await booked(eventId);
    const results = await Promise.all([
      remind(eventId, "payment"),
      remind(eventId, "payment"),
    ]);
    expect(results.filter((result) => "success" in result)).toHaveLength(1);
    expect(remindersTo(email)).toHaveLength(1);

    // Confirmed since: still reminded today, so the waiver waits too.
    await confirmRidePaymentAction({ eventId, bookingId });
    expect(await remind(eventId, "waiver")).toHaveProperty(
      "error.code",
      "conflict",
    );
    expect(await remind(eventId, "waiver", true)).toHaveProperty("success");
    expect(remindersTo(email)).toHaveLength(2);
  });

  test("a failed send doesn't use up the day", async () => {
    const eventId = await rideEvent();
    const { email, bookingId } = await booked(eventId);
    sendOk = false;
    try {
      await remind(eventId, "payment");
    } finally {
      sendOk = true;
    }
    expect(await remindedAt(eventId, bookingId)).toBeNull();
    expect(await remind(eventId, "payment")).toHaveProperty("success");
    expect(remindersTo(email)).toHaveLength(1);
    expect(await remindedAt(eventId, bookingId)).not.toBeNull();
  });

  test("view-only staff and anon can't send, and a cancelled event sends nothing", async () => {
    const eventId = await rideEvent();
    const { bookingId } = await booked(eventId);
    const volunteer = await signInAs(SEEDED_USERS.volunteer);
    for (const client of [volunteer, anonClient()]) {
      const { error } = await client.rpc("claim_ride_reminders", {
        p_event_id: eventId,
        p_booking_ids: [bookingId],
        p_group: "payment",
        p_include_recent: true,
      });
      expect(error).not.toBeNull();
    }
    currentSupabase = volunteer;
    try {
      expect(await remind(eventId, "payment")).toHaveProperty(
        "error.code",
        "forbidden",
      );
    } finally {
      currentSupabase = adminClient;
    }

    await service
      .from("events")
      .update({ status: "cancelled" })
      .eq("id", eventId);
    expect(await remind(eventId, "payment")).toHaveProperty(
      "error.code",
      "conflict",
    );
    expect(await remindedAt(eventId, bookingId)).toBeNull();
  });
});

test("the event reminder shows each registrant's own ride, and none without one", async () => {
  const eventId = await rideEvent();
  const unpaid = await booked(eventId);
  const confirmed = await booked(eventId);
  const without = await registration(eventId);
  await confirmRidePaymentAction({ eventId, bookingId: confirmed.bookingId });

  const context = await reminderTenantContext(
    service,
    tenantId,
    "http://localhost:3000",
  );
  for (const { id } of [unpaid, confirmed, without]) {
    expect(
      await sendEventReminder(service, context, {
        registrationId: id,
        dedupeKey: `event_reminder:${id}:test`,
        sentBy: null,
      }),
    ).toBe("sent");
  }
  const textTo = (email: string) => remindersTo(email)[0].text;
  expect(textTo(unpaid.email)).toContain("Amount due: $45.00");
  expect(textTo(confirmed.email)).toContain("Union Square, 6 AM");
  expect(textTo(confirmed.email)).toContain("waiver for Ana");
  expect(textTo(confirmed.email)).not.toContain(WAIVER_URL);
  expect(textTo(without.email)).not.toContain("Snow Bus Co");
});
