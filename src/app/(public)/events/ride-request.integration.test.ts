// Integration test (#2004): asking for partner ride seats while registering
// and afterwards, saying they are paid, and giving them up, as an anonymous
// registrant with an answers link and as a signed-in one. The booking rules
// themselves are #2003's (portal/events/partner-ride.integration.test.ts).
// Requires `bun run db:start && bun run db:reset`; run via
// `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mintConfirmationToken } from "@/lib/notifications/notification-email-token";
import {
  adminClient,
  anonClient,
  createPublishedEvent,
  enableModule,
  seededTenantId,
  serviceRoleClient,
  signIn,
  uniqueEmail,
  uniqueIp,
} from "../../../../test/integration-setup";

const service = serviceRoleClient();
const anon = anonClient();
const run = crypto.randomUUID().slice(0, 8);
const WAIVER_URL = `https://bus.example/waiver-${run}`;
const METHODS = [
  { key: "venmo", label: "Venmo", handle: "@org", instructions: "Friends" },
  { key: "zelle", label: "Zelle", handle: "z@org", instructions: "" },
];

let tenantId: string;
const cleanups: (() => PromiseLike<unknown>)[] = [];

async function must<T extends { error: unknown }>(result: PromiseLike<T>) {
  const settled = await result;
  if (settled.error) throw settled.error;
  return settled;
}

async function rideEvent(ride: Record<string, unknown> = {}) {
  const event = await createPublishedEvent({ name: `Ride request ${run}` });
  cleanups.push(event.cleanup);
  await must(
    adminClient
      .from("events")
      .update({ partner_ride_enabled: true, registration_enabled: true })
      .eq("id", event.id),
  );
  await must(
    service.from("event_partner_rides").insert({
      tenant_id: tenantId,
      event_id: event.id,
      company_name: "Snow Bus Co",
      price_per_seat: 45,
      seats: 4,
      payment_methods: ["venmo"],
      waiver_url: WAIVER_URL,
      ...ride,
    }),
  );
  return event.id as string;
}

function register(
  eventId: string,
  extra: Record<string, unknown> = {},
  client: SupabaseClient = anon,
) {
  return client.rpc("register_for_event", {
    p_event_id: eventId,
    p_name: "Ride Registrant",
    p_email: uniqueEmail(`ride-req-${run}`),
    p_phone: null,
    p_party_size: 2,
    p_notes: null,
    p_ip_address: uniqueIp(),
    ...extra,
  });
}

const RIDE = {
  p_ride_seats: 2,
  p_ride_rider_names: ["Ana", "Ben"],
  p_ride_payment_method: "venmo",
};
const REQUEST = {
  p_seats: 1,
  p_rider_names: ["Ana"],
  p_payment_method: "venmo",
};

const riderOf = (name: string, stop?: string) => ({
  name,
  email: `${name.toLowerCase()}@example.test`,
  phone: "212 555 0100",
  stop,
});
const STOPS = [
  { key: "bk", label: "Brooklyn", address: null, departs_at: null },
  { key: "usq", label: "Union Square", address: null, departs_at: null },
];

async function link(registrationId: string) {
  const { hash } = mintConfirmationToken();
  const { data } = await must(
    service.rpc("issue_registration_answer_link", {
      p_registration_id: registrationId,
      p_token_hash: hash,
      p_source: "confirmation",
    }),
  );
  return { hash, issued: data !== null };
}

type View = {
  booking: Record<string, unknown> | null;
  offer: Record<string, unknown> | null;
  party_size: number;
} | null;

async function view(hash: string) {
  const { data } = await must(
    anon.rpc("ride_booking_by_token", {
      p_token_hash: hash,
      p_ip_address: uniqueIp(),
    }),
  );
  return data as View;
}

function write(fn: string, hash: string, extra: Record<string, unknown> = {}) {
  return anon.rpc(fn, {
    p_token_hash: hash,
    p_ip_address: uniqueIp(),
    ...extra,
  });
}

async function offer(eventId: string) {
  const { data } = await must(
    anon.rpc("public_event_partner_ride", { p_event_id: eventId }),
  );
  return data as Record<string, unknown> | null;
}

async function setBooking(
  registrationId: string,
  values: Record<string, unknown>,
) {
  await must(
    service
      .from("event_ride_bookings")
      .update(values)
      .eq("registration_id", registrationId),
  );
}

beforeAll(async () => {
  tenantId = await seededTenantId();
  cleanups.push(await enableModule(tenantId, "constituent_accounts"));
  const { data: before } = await adminClient.rpc("ride_payment_methods");
  cleanups.push(() =>
    adminClient.rpc("set_ride_payment_methods", { p_methods: before ?? [] }),
  );
  await must(
    adminClient.rpc("set_ride_payment_methods", { p_methods: METHODS }),
  );
});

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

describe("the offer", () => {
  test("tells the public the price, seats left and how to pay, never the waiver", async () => {
    const eventId = await rideEvent();
    const before = await offer(eventId);
    expect(before).toMatchObject({
      company_name: "Snow Bus Co",
      price_per_seat: 45,
      seats_left: 4,
      deadline_passed: false,
      // The ride's own methods, not every one the organization takes.
      payment_methods: [METHODS[0]],
    });
    expect(JSON.stringify(before)).not.toContain(WAIVER_URL);

    await must(register(eventId, RIDE));
    expect((await offer(eventId))?.seats_left).toBe(2);
  });

  test("is nothing with the switch off, no method, or on a private event", async () => {
    const off = await rideEvent();
    await must(
      adminClient
        .from("events")
        .update({ partner_ride_enabled: false })
        .eq("id", off),
    );
    expect(await offer(off)).toBeNull();
    expect(await offer(await rideEvent({ payment_methods: [] }))).toBeNull();
    const hidden = await rideEvent();
    await must(
      adminClient
        .from("events")
        .update({ visibility: "private" })
        .eq("id", hidden),
    );
    expect(await offer(hidden)).toBeNull();
  });
});

describe("while registering", () => {
  test("holds the seats with the registration", async () => {
    const eventId = await rideEvent();
    const { data: id } = await must(register(eventId, RIDE));
    const { hash } = await link(id as string);
    expect(await view(hash)).toMatchObject({
      party_size: 2,
      booking: {
        status: "requested",
        seats: 2,
        amount: 90,
        payment_method: METHODS[0],
        waiver_url: null,
      },
    });
  });

  test("a ride that is full refuses the registration whole", async () => {
    const eventId = await rideEvent({ seats: 1 });
    const { error } = await register(eventId, RIDE);
    expect(error?.message).toBe("RIDE_FULL");
    const { count } = await service
      .from("event_registrations")
      .select("id", { count: "exact", head: true })
      .eq("event_id", eventId);
    expect(count).toBe(0);
    // And without one, there is nothing in the way.
    expect((await register(eventId)).error).toBeNull();
  });

  test("simultaneous registrations never oversell, nor deadlock", async () => {
    const eventId = await rideEvent({ seats: 3 });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => register(eventId, RIDE)),
    );
    expect(results.map(({ error }) => error?.message ?? "ok").sort()).toEqual([
      ...Array(4).fill("RIDE_FULL"),
      "ok",
    ]);
  });
});

describe("from the answers link", () => {
  test("a link is issued for a ride alone, and not without one", async () => {
    const eventId = await rideEvent();
    const { data: id } = await must(register(eventId));
    expect((await link(id as string)).issued).toBe(true);
    await must(
      adminClient
        .from("events")
        .update({ partner_ride_enabled: false })
        .eq("id", eventId),
    );
    expect((await link(id as string)).issued).toBe(false);
  });

  test("request, say it's paid, cancel, and request again", async () => {
    const eventId = await rideEvent();
    const { data: id } = await must(register(eventId));
    const { hash } = await link(id as string);
    expect(await view(hash)).toMatchObject({
      booking: null,
      offer: { seats_left: 4 },
    });

    await must(write("request_ride_by_token", hash, REQUEST));
    expect(
      (await write("request_ride_by_token", hash, REQUEST)).error?.message,
    ).toBe("RIDE_ALREADY_BOOKED");

    // A claim, however often it is made: never confirmed, never the waiver.
    await must(write("report_ride_payment_by_token", hash));
    await must(write("report_ride_payment_by_token", hash));
    expect((await view(hash))?.booking).toMatchObject({
      status: "payment_reported",
      waiver_url: null,
    });

    await must(write("cancel_ride_by_token", hash));
    expect(await view(hash)).toMatchObject({
      booking: { status: "cancelled" },
      offer: { seats_left: 4 },
    });
    expect((await write("cancel_ride_by_token", hash)).error?.message).toBe(
      "RIDE_BOOKING_NOT_FOUND",
    );
    // The registration is untouched, so they can change their mind.
    const { data: registration } = await must(
      service
        .from("event_registrations")
        .select("cancelled_at")
        .eq("id", id as string)
        .single(),
    );
    expect(registration?.cancelled_at).toBeNull();
    await must(write("request_ride_by_token", hash, REQUEST));
    expect((await view(hash))?.booking).toMatchObject({ status: "requested" });
  });

  test("a confirmed ride is not theirs to cancel, or to unconfirm", async () => {
    const eventId = await rideEvent();
    const { data: id } = await must(register(eventId, RIDE));
    await setBooking(id as string, {
      status: "confirmed",
      confirmed_at: new Date().toISOString(),
    });
    const { hash } = await link(id as string);
    expect((await write("cancel_ride_by_token", hash)).error?.message).toBe(
      "RIDE_CONFIRMED",
    );
    await must(write("report_ride_payment_by_token", hash));
    expect((await view(hash))?.booking).toMatchObject({
      status: "confirmed",
      waiver_url: WAIVER_URL,
    });
  });

  test("riders need every detail and a stop, and can be changed until the deadline (#2015)", async () => {
    const eventId = await rideEvent({ stops: STOPS });
    expect((await offer(eventId))?.stops).toEqual(STOPS);
    // By name alone, there is no knowing who boards where.
    expect((await register(eventId, RIDE)).error?.message).toBe(
      "RIDE_STOP_INVALID",
    );
    const attempt = (riders: unknown[]) =>
      register(eventId, { ...RIDE, p_ride_riders: riders });
    const ana = riderOf("Ana", "bk");
    for (const [ben, refusal] of [
      [{ ...riderOf("Ben", "bk"), name: " " }, "RIDE_RIDERS_INVALID"],
      [{ ...riderOf("Ben", "bk"), email: "ben" }, "RIDE_RIDER_EMAIL_INVALID"],
      [{ ...riderOf("Ben", "bk"), phone: "12" }, "RIDE_RIDER_PHONE_INVALID"],
      [riderOf("Ben"), "RIDE_STOP_INVALID"],
      [riderOf("Ben", "elsewhere"), "RIDE_STOP_INVALID"],
    ] as const) {
      expect((await attempt([ana, ben])).error?.message).toBe(refusal);
    }
    expect((await attempt([ana])).error?.message).toBe("RIDE_RIDERS_INVALID");

    const { data: id } = await must(attempt([ana, riderOf("Ben", "usq")]));
    const { hash } = await link(id as string);
    const update = (riders: unknown[]) =>
      write("update_ride_riders_by_token", hash, { p_riders: riders });
    await must(update([ana, riderOf("Bea", "bk")]));
    expect((await view(hash))?.booking?.riders).toMatchObject([
      { name: "Ana", stop: "bk", email: "ana@example.test" },
      { name: "Bea", stop: "bk", email: "bea@example.test" },
    ]);

    await must(
      service
        .from("event_partner_rides")
        .update({ payment_deadline: new Date(Date.now() - 1000).toISOString() })
        .eq("event_id", eventId),
    );
    expect((await update([ana, riderOf("Bea", "usq")])).error?.message).toBe(
      "RIDE_STOP_LOCKED",
    );
    // A late change of phone number is still worth having.
    await must(
      update([{ ...ana, phone: "646 555 0199" }, riderOf("Bea", "bk")]),
    );
  });

  test("a dead link does nothing", async () => {
    const { hash } = mintConfirmationToken();
    for (const [fn, extra] of [
      ["request_ride_by_token", REQUEST],
      ["report_ride_payment_by_token", {}],
      ["cancel_ride_by_token", {}],
      ["update_ride_riders_by_token", { p_riders: [riderOf("Ana")] }],
    ] as const) {
      expect((await write(fn, hash, extra)).error?.message).toBe(
        "LINK_INVALID",
      );
    }
  });
});

describe("signed in", () => {
  test("their own registration, and nobody else's", async () => {
    const eventId = await rideEvent();
    const email = uniqueEmail(`ride-my-req-${run}`);
    const { data: user } = await must(
      service.auth.admin.createUser({
        email,
        password: "password123",
        email_confirm: true,
      }),
    );
    const { data: person } = await must(
      service
        .from("people")
        .insert({
          tenant_id: tenantId,
          source_type: "other",
          name: "Morgan Mine",
          email,
          auth_user_id: user.user!.id,
        })
        .select("id")
        .single(),
    );
    cleanups.push(async () => {
      await service
        .from("event_registrations")
        .delete()
        .eq("event_id", eventId);
      await service.from("people").delete().eq("id", person!.id);
      await service.auth.admin.deleteUser(user.user!.id);
    });
    const me = await signIn(email);

    const { data: mine } = await must(
      me.rpc("register_myself_for_event", {
        p_event_id: eventId,
        p_party_size: 2,
        p_ip_address: uniqueIp(),
        ...RIDE,
      }),
    );
    const own = { p_registration_id: mine as string };
    await must(me.rpc("report_my_ride_payment", own));
    await must(me.rpc("cancel_my_ride", own));
    await must(me.rpc("request_my_ride", { ...own, ...REQUEST }));
    await must(
      me.rpc("update_my_ride_riders", { ...own, p_riders: [riderOf("Ana")] }),
    );
    const { data } = await must(me.rpc("my_ride_booking", own));
    expect((data as View)?.booking).toMatchObject({
      status: "requested",
      seats: 1,
    });

    const { data: other } = await must(register(eventId, RIDE));
    const theirs = { p_registration_id: other as string };
    for (const { error } of [
      await me.rpc("report_my_ride_payment", theirs),
      await me.rpc("cancel_my_ride", theirs),
      await me.rpc("request_my_ride", { ...theirs, ...REQUEST }),
      await me.rpc("update_my_ride_riders", {
        ...theirs,
        p_riders: [riderOf("Ana"), riderOf("Ben")],
      }),
    ]) {
      expect(error?.message).toBe("REGISTRATION_NOT_FOUND");
    }
    // The unscoped versions are the server's alone.
    for (const client of [anon, me]) {
      const { error } = await client.rpc("cancel_registrant_ride", {
        p_tenant_id: tenantId,
        ...theirs,
      });
      expect(error?.code).toBe("42501");
    }
  });
});
