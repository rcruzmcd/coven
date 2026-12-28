// Integration test (#2003): an event's partner ride -- its settings, holding
// seats without overselling, and who can read the company's waiver link --
// against a real local stack. Requires `bun run db:start && bun run db:reset`
// first; run via `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mintConfirmationToken } from "@/lib/notifications/notification-email-token";
import { parsePaymentMethods } from "@/lib/payment-methods";
import {
  SEEDED_USERS,
  adminClient,
  anonClient,
  createPublishedEvent,
  enableModule,
  seededTenantId,
  serviceRoleClient,
  signIn,
  signInAs,
  uniqueEmail,
  uniqueIp,
} from "../../../../../test/integration-setup";

mock.module("next/cache", () => ({ revalidatePath: mock(() => {}) }));

let currentSupabase: SupabaseClient = adminClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));

const { updateEventPartnerRideAction, updateRidePaymentMethodsAction } =
  await import("./partner-ride-actions");

const service = serviceRoleClient();
const anon = anonClient();
const run = crypto.randomUUID().slice(0, 8);
const WAIVER_URL = `https://bus.example/waiver-${run}`;
const VENMO = {
  key: "venmo",
  label: "Venmo",
  handle: "@org",
  instructions: "",
};
const ZELLE = { key: "zelle", label: "Zelle", handle: "", instructions: "" };

let tenantId: string;
const cleanups: (() => Promise<void>)[] = [];

function rideForm(fields: Record<string, string> = {}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries({
    companyName: "Snow Bus Co",
    pickupDetails: "Union Square, 6 AM",
    pricePerSeat: "45",
    seats: "3",
    paymentMethods: "venmo",
    waiverUrl: WAIVER_URL,
    waiverInstructions: "Bring ID",
    ...fields,
  })) {
    formData.set(key, value);
  }
  return formData;
}

async function rideEvent(fields: Record<string, string> = {}) {
  const event = await createPublishedEvent({ name: `Partner ride ${run}` });
  cleanups.push(event.cleanup);
  const { error } = await adminClient
    .from("events")
    .update({ partner_ride_enabled: true })
    .eq("id", event.id);
  if (error) throw error;
  expect(
    await updateEventPartnerRideAction(event.id, rideForm(fields)),
  ).toEqual({ success: true });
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
      email: uniqueEmail(`ride-${run}`),
      party_size: 2,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

function book(
  eventId: string,
  registrationId: string,
  extra: Record<string, unknown> = {},
) {
  return service.rpc("create_ride_booking", {
    p_tenant_id: tenantId,
    p_event_id: eventId,
    p_registration_id: registrationId,
    p_seats: 2,
    p_rider_names: ["Ana", "Ben"],
    p_payment_method: "venmo",
    ...extra,
  });
}

async function booking(id: string) {
  const { data, error } = await adminClient
    .from("event_ride_bookings")
    .select("status, seats, unit_price, confirmed_at, cancelled_at")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function setStatus(id: string, status: "confirmed" | "requested") {
  const { error } = await service
    .from("event_ride_bookings")
    .update({
      status,
      confirmed_at: status === "confirmed" ? new Date().toISOString() : null,
    })
    .eq("id", id);
  if (error) throw error;
}

async function cancelRegistration(id: string) {
  const { error } = await service
    .from("event_registrations")
    .update({
      cancelled_at: new Date().toISOString(),
      cancellation_reason: "not_attending",
    })
    .eq("id", id);
  if (error) throw error;
}

beforeAll(async () => {
  tenantId = await seededTenantId();
  cleanups.push(await enableModule(tenantId, "constituent_accounts"));
  const { data } = await adminClient.rpc("ride_payment_methods");
  const before = parsePaymentMethods(data);
  cleanups.push(async () => {
    currentSupabase = adminClient;
    await updateRidePaymentMethodsAction(before);
  });
  expect(await updateRidePaymentMethodsAction([VENMO, ZELLE])).toEqual({
    success: true,
  });
});

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

describe("settings", () => {
  test("save, save again over the same row, and leave other events alone", async () => {
    const eventId = await rideEvent();
    const other = await createPublishedEvent();
    cleanups.push(other.cleanup);
    await updateEventPartnerRideAction(eventId, rideForm({ seats: "40" }));

    // The event page's own embed, beside a bare embed of registrations: the
    // new tables must not make either ambiguous (PGRST201).
    const { data, error } = await adminClient
      .from("events")
      .select(
        "id, partner_ride_enabled, partner_ride:event_partner_rides(company_name, seats, price_per_seat, payment_deadline), event_registrations(id)",
      )
      .in("id", [eventId, other.id]);
    expect(error).toBeNull();
    const byId = new Map((data ?? []).map((row) => [row.id, row]));
    expect(byId.get(eventId)?.partner_ride as unknown).toEqual({
      company_name: "Snow Bus Co",
      seats: 40,
      price_per_seat: 45,
      payment_deadline: null,
    });
    expect(byId.get(other.id)).toMatchObject({
      partner_ride_enabled: false,
      partner_ride: null,
    });
  });

  test("refuses the switch off, a late deadline, a bad link and an unknown method", async () => {
    const off = await createPublishedEvent();
    cleanups.push(off.cleanup);
    expect(
      await updateEventPartnerRideAction(off.id, rideForm()),
    ).toHaveProperty("error");

    const eventId = await rideEvent();
    for (const fields of <Record<string, string>[]>[
      { paymentDeadline: new Date(Date.now() + 9e8).toISOString() },
      { waiverUrl: "javascript:alert(1)" },
      { paymentMethods: "barter" },
    ]) {
      const result = await updateEventPartnerRideAction(
        eventId,
        rideForm(fields),
      );
      // Our own sentence, not the fallback for an unmapped error.
      expect("error" in result && result.error).toBeTruthy();
      expect("error" in result && result.error).not.toContain("Could not save");
    }
  });

  test("view-only staff can change neither the ride nor the methods", async () => {
    const eventId = await rideEvent();
    const volunteer = await signInAs(SEEDED_USERS.volunteer);
    const save = await volunteer.rpc("save_event_partner_ride", {
      p_event_id: eventId,
      p_company_name: "Hijack",
      p_pickup_details: "",
      p_return_details: "",
      p_price_per_seat: 1,
      p_seats: 1,
      p_payment_deadline: null,
      p_payment_methods: [],
      p_waiver_url: "",
      p_waiver_instructions: "",
    });
    expect(save.error?.message).toBe("PERMISSION_DENIED");
    const methods = await volunteer.rpc("set_ride_payment_methods", {
      p_methods: [],
    });
    expect(methods.error?.message).toBe("PERMISSION_DENIED");
    // No write grant, even for an admin.
    const direct = await adminClient
      .from("event_partner_rides")
      .update({ seats: 1 })
      .eq("event_id", eventId);
    expect(direct.error).not.toBeNull();
  });
});

describe("holding seats", () => {
  test("simultaneous requests never exceed the seats available", async () => {
    // Three seats, parties of two: exactly one fits.
    const eventId = await rideEvent({ seats: "3" });
    const registrations = await Promise.all(
      Array.from({ length: 6 }, () => registration(eventId)),
    );
    const results = await Promise.all(
      registrations.map((id) => book(eventId, id)),
    );
    expect(results.filter((result) => !result.error)).toHaveLength(1);
    expect(
      results.flatMap((result) => (result.error ? [result.error.message] : [])),
    ).toEqual(Array(5).fill("RIDE_FULL"));
  });

  test("one registration asking twice at once gets one booking", async () => {
    const eventId = await rideEvent({ seats: "20" });
    const id = await registration(eventId);
    const results = await Promise.all([book(eventId, id), book(eventId, id)]);
    expect(results.map((result) => result.error?.message).sort()).toEqual([
      "RIDE_ALREADY_BOOKED",
      undefined,
    ]);
  });

  test("a new price leaves existing bookings alone", async () => {
    const eventId = await rideEvent({ seats: "20" });
    const first = await book(eventId, await registration(eventId));
    await updateEventPartnerRideAction(
      eventId,
      rideForm({ seats: "20", pricePerSeat: "60" }),
    );
    const second = await book(eventId, await registration(eventId));
    expect((await booking(first.data as string)).unit_price).toBe(45);
    expect((await booking(second.data as string)).unit_price).toBe(60);
  });

  test("cancelling the registration frees its seats and keeps that it was paid", async () => {
    const eventId = await rideEvent({ seats: "2" });
    const leaving = await registration(eventId);
    const waiting = await registration(eventId);
    const { data: id } = await book(eventId, leaving);
    await setStatus(id as string, "confirmed");
    expect((await book(eventId, waiting)).error?.message).toBe("RIDE_FULL");

    await cancelRegistration(leaving);
    const cancelled = await booking(id as string);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.confirmed_at).not.toBeNull();
    expect((await book(eventId, waiting)).error).toBeNull();
  });

  test("a test registration holds no seat", async () => {
    const eventId = await rideEvent({ seats: "2" });
    const trial = await registration(eventId, { is_test: true });
    expect((await book(eventId, trial)).error).toBeNull();
    expect((await book(eventId, await registration(eventId))).error).toBeNull();
  });

  test("refuses what the ride does not offer", async () => {
    const eventId = await rideEvent({ seats: "20" });
    const id = await registration(eventId);
    const refusal = async (extra: Record<string, unknown>) =>
      (await book(eventId, id, extra)).error?.message;

    expect(await refusal({ p_seats: 3, p_rider_names: ["A", "B", "C"] })).toBe(
      "RIDE_SEATS_INVALID",
    );
    expect(await refusal({ p_rider_names: ["Ana"] })).toBe(
      "RIDE_RIDERS_INVALID",
    );
    expect(await refusal({ p_rider_names: ["Ana", " "] })).toBe(
      "RIDE_RIDERS_INVALID",
    );
    // The organization takes Zelle; this ride does not.
    expect(await refusal({ p_payment_method: "zelle" })).toBe(
      "RIDE_PAYMENT_METHOD_INVALID",
    );

    await updateEventPartnerRideAction(
      eventId,
      rideForm({ paymentDeadline: new Date(Date.now() - 6e4).toISOString() }),
    );
    expect(await refusal({})).toBe("RIDE_DEADLINE_PASSED");
    // Staff may still add someone.
    expect(await refusal({ p_enforce_deadline: false })).toBeUndefined();

    await adminClient
      .from("events")
      .update({ partner_ride_enabled: false })
      .eq("id", eventId);
    const later = await registration(eventId);
    expect((await book(eventId, later)).error?.message).toBe(
      "RIDE_NOT_OFFERED",
    );
  });

  test("nobody but the server can call it", async () => {
    const eventId = await rideEvent();
    const id = await registration(eventId);
    for (const client of [anon, adminClient]) {
      const { error } = await client.rpc("create_ride_booking", {
        p_tenant_id: tenantId,
        p_event_id: eventId,
        p_registration_id: id,
        p_seats: 1,
        p_rider_names: ["Ana"],
        p_payment_method: "venmo",
      });
      expect(error?.code).toBe("42501");
    }
  });
});

describe("the waiver link", () => {
  async function byToken(registrationId: string) {
    const { hash } = mintConfirmationToken();
    const { error: issueError } = await service.rpc(
      "issue_registration_answer_link",
      {
        p_registration_id: registrationId,
        p_token_hash: hash,
        p_source: "confirmation",
      },
    );
    if (issueError) throw issueError;
    const { data, error } = await anon.rpc("ride_booking_by_token", {
      p_token_hash: hash,
      p_ip_address: uniqueIp(),
    });
    if (error) throw error;
    return data as Record<string, unknown> | null;
  }

  test("reaches a registrant's own link only once confirmed", async () => {
    const eventId = await rideEvent({ seats: "20" });
    // A link is only issued for an event that uses one; carpools do.
    await adminClient
      .from("events")
      .update({ carpools_enabled: true })
      .eq("id", eventId);
    const id = await registration(eventId);
    expect(await byToken(id)).toBeNull();

    const { data: bookingId } = await book(eventId, id);
    const requested = await byToken(id);
    expect(requested).toMatchObject({
      status: "requested",
      seats: 2,
      amount: 90,
      payment_method: VENMO,
      riders: [
        { name: "Ana", waiver_completed: false },
        { name: "Ben", waiver_completed: false },
      ],
      waiver_url: null,
      waiver_instructions: null,
    });
    expect(JSON.stringify(requested)).not.toContain(WAIVER_URL);

    await setStatus(bookingId as string, "confirmed");
    expect(await byToken(id)).toMatchObject({
      status: "confirmed",
      waiver_url: WAIVER_URL,
      waiver_instructions: "Bring ID",
    });

    // Undone, it is gone again; switched off, so is the whole card.
    await setStatus(bookingId as string, "requested");
    expect((await byToken(id))?.waiver_url).toBeNull();
    await adminClient
      .from("events")
      .update({ partner_ride_enabled: false })
      .eq("id", eventId);
    expect(await byToken(id)).toBeNull();
  });

  test("is closed to anon and to a signed-in registrant reading the tables", async () => {
    const eventId = await rideEvent({ seats: "20" });
    const email = uniqueEmail(`ride-my-${run}`);
    const { data: user, error: userError } =
      await service.auth.admin.createUser({
        email,
        password: "password123",
        email_confirm: true,
      });
    if (userError) throw userError;
    const { data: person, error: personError } = await service
      .from("people")
      .insert({
        tenant_id: tenantId,
        source_type: "other",
        name: "Morgan Mine",
        email,
        auth_user_id: user.user!.id,
      })
      .select("id")
      .single();
    if (personError) throw personError;
    const mine = await registration(eventId, { email, person_id: person.id });
    cleanups.push(async () => {
      await service.from("event_registrations").delete().eq("id", mine);
      await service.from("people").delete().eq("id", person.id);
      await service.auth.admin.deleteUser(user.user!.id);
    });
    const theirs = await registration(eventId);
    const { data: bookingId } = await book(eventId, mine);
    const { data: otherId } = await book(eventId, theirs);
    await setStatus(otherId as string, "confirmed");

    const registrant = await signIn(email);
    for (const client of [anon, registrant]) {
      for (const table of [
        "event_partner_rides",
        "event_ride_bookings",
        "event_ride_booking_riders",
      ]) {
        const { data } = await client
          .from(table)
          .select("id")
          .eq("event_id", eventId);
        expect(data ?? []).toEqual([]);
      }
      const card = await client.rpc("ride_booking_card", {
        p_registration_id: theirs,
      });
      expect(card.error?.code).toBe("42501");
    }

    const read = async (id: string) =>
      (await registrant.rpc("my_ride_booking", { p_registration_id: id }))
        .data as Record<string, unknown> | null;
    expect(await read(mine)).toMatchObject({
      status: "requested",
      waiver_url: null,
    });
    expect(await read(theirs)).toBeNull();
    await setStatus(bookingId as string, "confirmed");
    expect((await read(mine))?.waiver_url).toBe(WAIVER_URL);
  });
});
