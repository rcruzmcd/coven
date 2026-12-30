// Integration test (#2005): staff confirming partner ride payments, tracking
// waivers, releasing seats and adding bookings, against a real local stack.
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
  addRideBookingAction,
  confirmRidePaymentAction,
  releaseRideSeatsAction,
  resendRideInstructionsAction,
  setRiderWaiverAction,
  undoRideConfirmationAction,
  updateBookingRidersAction,
  updateEventPartnerRideAction,
  updateRidePaymentMethodsAction,
} = await import("./partner-ride-actions");
const { loadEventRide } = await import("@/lib/portal/event-ride");

const service = serviceRoleClient();
const run = crypto.randomUUID().slice(0, 8);
const WAIVER_URL = `https://bus.example/staff-waiver-${run}`;
let tenantId: string;
const cleanups: (() => Promise<void>)[] = [];

async function rideEvent(seats = 20, paymentDeadline = "") {
  const event = await createPublishedEvent({ name: `Ride staff ${run}` });
  cleanups.push(event.cleanup);
  const { error } = await adminClient
    .from("events")
    .update({ partner_ride_enabled: true })
    .eq("id", event.id);
  if (error) throw error;
  const form = new FormData();
  for (const [key, value] of Object.entries({
    companyName: "Snow Bus Co",
    pricePerSeat: "45",
    seats: String(seats),
    paymentMethods: "venmo",
    waiverUrl: WAIVER_URL,
    waiverInstructions: "Bring ID",
    paymentDeadline,
  })) {
    form.set(key, value);
  }
  expect(await updateEventPartnerRideAction(event.id, form)).toEqual({
    success: true,
  });
  return event.id as string;
}

async function registration(
  eventId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await service
    .from("event_registrations")
    .insert({
      tenant_id: tenantId,
      event_id: eventId,
      name: "Ride Registrant",
      email: uniqueEmail(`ride-staff-${run}`),
      party_size: 2,
      ...extra,
    })
    .select("id, email")
    .single();
  if (error) throw error;
  return data as { id: string; email: string };
}

async function book(eventId: string, registrationId: string) {
  const { data, error } = await service.rpc("create_ride_booking", {
    p_tenant_id: tenantId,
    p_event_id: eventId,
    p_registration_id: registrationId,
    p_seats: 2,
    p_rider_names: ["Ana", "Ben"],
    p_payment_method: "venmo",
  });
  if (error) throw error;
  return data as string;
}

const person = (name: string, stop = "") => ({
  name,
  email: `${name.toLowerCase()}@example.test`,
  phone: "212 555 0100",
  stop,
});

async function only(eventId: string) {
  const ride = await loadEventRide(adminClient, eventId);
  expect(ride?.bookings).toHaveLength(1);
  return ride!.bookings[0];
}

const sentTo = (email: string) => sent.filter((row) => row.to === email);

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

describe("confirming a payment", () => {
  test("twice at once records who and when, and sends the waiver once", async () => {
    const eventId = await rideEvent();
    const { id, email } = await registration(eventId);
    const bookingId = await book(eventId, id);

    const results = await Promise.all([
      confirmRidePaymentAction({ eventId, bookingId }),
      confirmRidePaymentAction({ eventId, bookingId }),
    ]);
    // One call moved it and sent; the other found it done.
    expect(results).toContainEqual({ success: true, email: "sent" });
    expect(results).toContainEqual({ success: true, email: null });
    expect(sentTo(email)).toHaveLength(1);
    expect(sentTo(email)[0].text).toContain(WAIVER_URL);

    const row = await only(eventId);
    expect(row.status).toBe("confirmed");
    expect(row.confirmedAt).not.toBeNull();
    expect(row.confirmedByName).toBeTruthy();
    expect(row.instructionsSentAt).not.toBeNull();

    const { data: history } = await adminClient
      .from("outbound_messages")
      .select("kind, status, body")
      .eq("record_id", id);
    expect(history).toEqual([
      { kind: "partner_ride_confirmed", status: "sent", body: "" },
    ]);

    // Undone and confirmed again, the email that went is not sent twice.
    expect(await undoRideConfirmationAction({ eventId, bookingId })).toEqual({
      success: true,
    });
    expect((await only(eventId)).status).toBe("requested");
    expect(await confirmRidePaymentAction({ eventId, bookingId })).toEqual({
      success: true,
      email: "already_sent",
    });
    expect(sentTo(email)).toHaveLength(1);
  });

  test("a failed email leaves it confirmed, for Resend to finish", async () => {
    const eventId = await rideEvent();
    const { id, email } = await registration(eventId);
    const bookingId = await book(eventId, id);
    sendOk = false;
    try {
      expect(await confirmRidePaymentAction({ eventId, bookingId })).toEqual({
        success: true,
        email: "failed",
      });
    } finally {
      sendOk = true;
    }
    const failed = await only(eventId);
    expect(failed.status).toBe("confirmed");
    expect(failed.instructionsSentAt).toBeNull();

    expect(await resendRideInstructionsAction({ eventId, bookingId })).toEqual({
      success: true,
    });
    expect(sentTo(email)).toHaveLength(1);
    expect((await only(eventId)).instructionsSentAt).not.toBeNull();
  });

  test("with no address it still confirms, and says nothing was sent", async () => {
    const eventId = await rideEvent();
    const { id } = await registration(eventId, { email: "" });
    const bookingId = await book(eventId, id);
    expect(await confirmRidePaymentAction({ eventId, bookingId })).toEqual({
      success: true,
      email: "no_address",
    });
    expect((await only(eventId)).status).toBe("confirmed");
  });

  test("an undo returns to what the registrant had said", async () => {
    const eventId = await rideEvent();
    const { id } = await registration(eventId);
    const bookingId = await book(eventId, id);
    await service
      .from("event_ride_bookings")
      .update({
        status: "payment_reported",
        payment_reported_at: new Date().toISOString(),
      })
      .eq("id", bookingId);
    await confirmRidePaymentAction({ eventId, bookingId });
    await undoRideConfirmationAction({ eventId, bookingId });
    const row = await only(eventId);
    expect(row.status).toBe("payment_reported");
    expect(row.confirmedAt).toBeNull();
  });
});

test("waivers are marked per rider, once the payment is confirmed", async () => {
  const eventId = await rideEvent();
  const { id } = await registration(eventId);
  const bookingId = await book(eventId, id);
  const riderId = (await only(eventId)).riders[0].id;
  expect(
    await setRiderWaiverAction({ eventId, riderId, done: true }),
  ).toHaveProperty("error.code", "conflict");

  await confirmRidePaymentAction({ eventId, bookingId });
  await setRiderWaiverAction({ eventId, riderId, done: true });
  const [ana, ben] = (await only(eventId)).riders;
  expect(ana.waiverCompletedAt).not.toBeNull();
  expect(ana.waiverMarkedByName).toBeTruthy();
  expect(ben.waiverCompletedAt).toBeNull();

  await setRiderWaiverAction({ eventId, riderId, done: false });
  expect((await only(eventId)).riders[0].waiverCompletedAt).toBeNull();
});

test("releasing seats makes them available at once, but never paid ones", async () => {
  const eventId = await rideEvent(2);
  const first = await registration(eventId);
  const second = await registration(eventId);
  const bookingId = await book(eventId, first.id);
  const add = () =>
    addRideBookingAction({
      eventId,
      registrationId: second.id,
      request: {
        seats: 2,
        riders: [person("Cy"), person("Di")],
        paymentMethod: "venmo",
      },
      email: false,
    });
  expect(await add()).toHaveProperty("error.code", "conflict");

  await confirmRidePaymentAction({ eventId, bookingId });
  expect(await releaseRideSeatsAction({ eventId, bookingId })).toHaveProperty(
    "error.code",
    "conflict",
  );
  await undoRideConfirmationAction({ eventId, bookingId });
  expect(await releaseRideSeatsAction({ eventId, bookingId })).toEqual({
    success: true,
  });
  expect(await add()).toEqual({ success: true, email: null });
});

test("staff add seats after the deadline, and can email how to pay", async () => {
  const eventId = await rideEvent(
    20,
    new Date(Date.now() - 60_000).toISOString(),
  );
  const { id, email } = await registration(eventId);
  expect(
    await addRideBookingAction({
      eventId,
      registrationId: id,
      request: { seats: 1, riders: [person("Ana")], paymentMethod: "venmo" },
      email: true,
    }),
  ).toEqual({ success: true, email: "sent" });
  const row = await only(eventId);
  expect(row.pastDeadline).toBe(true);
  expect(sentTo(email)[0].text).toContain(row.referenceCode);
  expect(sentTo(email)[0].text).not.toContain(WAIVER_URL);

  const trial = await registration(eventId, { is_test: true });
  expect(
    await addRideBookingAction({
      eventId,
      registrationId: trial.id,
      request: { seats: 1, riders: [person("Tess")], paymentMethod: "venmo" },
      email: false,
    }),
  ).toHaveProperty("error.code", "conflict");
});

test("staff fill in a booking made by name alone, but can't rename a done waiver (#2015)", async () => {
  const eventId = await rideEvent();
  const { id } = await registration(eventId);
  const bookingId = await book(eventId, id);
  expect((await only(eventId)).detailsMissing).toBe(true);

  const save = (first: string) =>
    updateBookingRidersAction({
      eventId,
      bookingId,
      riders: [person(first), person("Ben")],
    });
  expect(await save("Ana")).toEqual({ success: true });
  const saved = await only(eventId);
  expect(saved.detailsMissing).toBe(false);
  expect(saved.riders.map((rider) => rider.email)).toEqual([
    "ana@example.test",
    "ben@example.test",
  ]);

  await confirmRidePaymentAction({ eventId, bookingId });
  await setRiderWaiverAction({
    eventId,
    riderId: saved.riders[0].id,
    done: true,
  });
  expect(await save("Zed")).toHaveProperty("error.code", "conflict");
  expect(await save("Ana")).toEqual({ success: true });
});

test("a stop is kept through a rename, and can't be removed from under a rider (#2015)", async () => {
  const eventId = await rideEvent();
  const settings = (stops?: unknown) => {
    const form = new FormData();
    form.set("companyName", "Snow Bus Co");
    form.set("pricePerSeat", "45");
    form.set("seats", "20");
    form.set("paymentMethods", "venmo");
    if (stops) form.set("stops", JSON.stringify(stops));
    return updateEventPartnerRideAction(eventId, form);
  };
  expect(
    await settings([{ label: "Union Square" }, { label: "Brooklyn" }]),
  ).toEqual({ success: true });
  const stops = (await loadEventRide(adminClient, eventId))!.stops;
  expect(stops.map(({ key }) => key)).toEqual(["union-square", "brooklyn"]);

  const { id } = await registration(eventId);
  const add = (stop: string) =>
    addRideBookingAction({
      eventId,
      registrationId: id,
      request: {
        seats: 1,
        riders: [person("Ana", stop)],
        paymentMethod: "venmo",
      },
      email: false,
    });
  expect(await add("nowhere")).toHaveProperty("error.code", "conflict");
  expect(await add("union-square")).toMatchObject({ success: true });

  expect(await settings([stops[1]])).toHaveProperty("error");
  expect(await settings([{ ...stops[0], label: "17th St" }, stops[1]])).toEqual(
    { success: true },
  );
  const ride = await loadEventRide(adminClient, eventId);
  expect(ride!.stops[0]).toMatchObject({
    key: "union-square",
    label: "17th St",
  });
  expect(ride!.bookings[0].riders[0].stop).toBe("union-square");
});

test("view-only staff read the list and change nothing; anon reads nothing", async () => {
  const eventId = await rideEvent();
  const { id } = await registration(eventId);
  const bookingId = await book(eventId, id);
  const riderId = (await only(eventId)).riders[0].id;
  const volunteer = await signInAs(SEEDED_USERS.volunteer);
  expect((await loadEventRide(volunteer, eventId))?.bookings).toHaveLength(1);

  for (const client of [volunteer, anonClient()]) {
    for (const [fn, args] of [
      ["confirm_ride_booking", { p_booking_id: bookingId }],
      ["undo_ride_confirmation", { p_booking_id: bookingId }],
      ["release_ride_booking", { p_booking_id: bookingId }],
      [
        "update_ride_booking_riders",
        { p_booking_id: bookingId, p_riders: [person("X"), person("Y")] },
      ],
      ["set_ride_rider_waiver", { p_rider_id: riderId, p_done: true }],
      [
        "add_ride_booking",
        {
          p_event_id: eventId,
          p_registration_id: id,
          p_seats: 1,
          p_rider_names: ["X"],
          p_payment_method: "venmo",
        },
      ],
    ] as const) {
      const { error } = await client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
    }
  }
  // Not reachable by anybody signed in: it skips the guards around it.
  const internal = await adminClient.rpc("ride_booking_for_staff", {
    p_booking_id: bookingId,
  });
  expect(internal.error?.code).toBe("42501");
  expect((await only(eventId)).status).toBe("requested");
});
