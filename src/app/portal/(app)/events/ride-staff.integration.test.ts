// Integration test (#2005): staff confirming partner ride payments, tracking
// waivers, releasing seats and adding bookings, against a real local stack.
// Requires `bun run db:start && bun run db:reset` first; run via
// `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as nextServer from "next/server";
import { hashConfirmationToken } from "@/lib/notifications/notification-email-token";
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

const deferred: Promise<unknown>[] = [];
mock.module("next/server", () => ({
  ...nextServer,
  after: (work: () => Promise<unknown>) => {
    deferred.push(work());
  },
}));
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
    expect(results).toContainEqual({
      success: true,
      email: "sent",
      waivers: { sent: 0, failed: 0 },
    });
    expect(results).toContainEqual({
      success: true,
      email: null,
      waivers: { sent: 0, failed: 0 },
    });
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
    expect(
      await confirmRidePaymentAction({ eventId, bookingId }),
    ).toMatchObject({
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
      expect(
        await confirmRidePaymentAction({ eventId, bookingId }),
      ).toMatchObject({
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
    expect(
      await confirmRidePaymentAction({ eventId, bookingId }),
    ).toMatchObject({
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
  expect(sentTo(email)[0].text).toContain("Put the name you registered with");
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

describe("the organization's own waiver (#2015)", () => {
  const VERSION = 2_000_000 + Math.floor(Math.random() * 1_000_000);
  beforeAll(async () => {
    const { data: before } = await service
      .from("app_settings")
      .select("value")
      .eq("tenant_id", tenantId)
      .eq("key", "legal_publication.waiver")
      .maybeSingle();
    const { error } = await service.from("legal_document_versions").insert({
      tenant_id: tenantId,
      document: "waiver",
      version: VERSION,
      content: {
        title: "Waiver",
        last_updated: "x",
        summary: [],
        sections: [],
      },
      effective_at: new Date().toISOString(),
      time_zone: "UTC",
    });
    if (error) throw error;
    const setting = { tenant_id: tenantId, key: "legal_publication.waiver" };
    await service
      .from("app_settings")
      .upsert({ ...setting, value: true }, { onConflict: "tenant_id,key" });
    cleanups.push(async () => {
      if (before) {
        await service
          .from("app_settings")
          .upsert({ ...setting, ...before }, { onConflict: "tenant_id,key" });
      } else {
        await service.from("app_settings").delete().match(setting);
      }
      await service
        .from("legal_document_versions")
        .delete()
        .match({ tenant_id: tenantId, document: "waiver", version: VERSION });
    });
  });

  const anon = anonClient();
  let ip = 1;
  const nextIp = () => `198.51.100.${(ip += 1)}`;
  const tokenFor = (email: string) =>
    sentTo(email)
      .at(-1)
      ?.text.match(/ride-waiver\?t=([0-9a-f]{64})/)?.[1] ?? "";
  const open = (token: string) =>
    anon.rpc("ride_waiver_by_token", {
      p_token_hash: hashConfirmationToken(token),
      p_ip_address: nextIp(),
    });
  const accept = (
    token: string,
    guardian: string | null = null,
    version = VERSION,
  ) =>
    anon.rpc("accept_ride_waiver_by_token", {
      p_token_hash: hashConfirmationToken(token),
      p_version: version,
      p_guardian_name: guardian,
      p_ip_address: nextIp(),
    });

  /** A confirmed booking for the registrant and one other rider. */
  async function ownWaiverRide(extra: Record<string, unknown> = {}) {
    const eventId = await rideEvent();
    const form = new FormData();
    for (const [key, value] of Object.entries({
      companyName: "Snow Bus Co",
      pricePerSeat: "45",
      seats: "20",
      paymentMethods: "venmo",
      waiverUrl: WAIVER_URL,
      waiverSource: "organization",
    })) {
      form.set(key, value);
    }
    expect(await updateEventPartnerRideAction(eventId, form)).toEqual({
      success: true,
    });
    const reg = await registration(eventId, extra);
    const other = uniqueEmail(`ride-other-${run}`);
    const riders = [
      { ...person("Ride Registrant"), email: reg.email },
      { ...person("Ben"), email: other },
    ];
    expect(
      await addRideBookingAction({
        eventId,
        registrationId: reg.id,
        request: { seats: 2, riders, paymentMethod: "venmo" },
        email: false,
      }),
    ).toMatchObject({ success: true });
    const bookingId = (await only(eventId)).id;
    return { eventId, bookingId, reg, other, riders };
  }

  test("each rider gets their own link once paid, and accepts only for themselves", async () => {
    const { eventId, bookingId, reg, other } = await ownWaiverRide();
    expect(sentTo(other)).toHaveLength(0);
    expect(
      await confirmRidePaymentAction({ eventId, bookingId }),
    ).toMatchObject({ email: "sent", waivers: { sent: 2, failed: 0 } });

    // The registrant's mail never carries the other rider's link.
    const theirs = tokenFor(other);
    expect(theirs).toHaveLength(64);
    expect(
      sentTo(reg.email)
        .map((row) => row.text)
        .join(),
    ).not.toContain(theirs);
    // Nor does either carry the company's.
    expect(sent.map((row) => row.text).join()).not.toContain(WAIVER_URL + "?");

    const { data } = await open(theirs);
    expect(data).toMatchObject({ rider_name: "Ben", accepted_at: null });
    expect(JSON.stringify(data)).not.toContain(reg.email);

    expect((await accept(theirs, null, VERSION - 1)).error?.message).toBe(
      "WAIVER_CHANGED",
    );
    expect((await accept(theirs, " ")).error?.message).toBe(
      "RIDE_GUARDIAN_NAME_INVALID",
    );
    expect((await accept(theirs)).error).toBeNull();
    // Again changes nothing: the first acceptance is the record.
    expect((await accept(theirs, "Somebody Else")).error).toBeNull();
    const [mine, ben] = (await only(eventId)).riders;
    expect(mine.waiverCompletedAt).toBeNull();
    expect(ben.waiverCompletedAt).not.toBeNull();
    expect(ben.waiverGuardianName).toBeNull();

    // Staff have nothing to tick on anybody's behalf.
    expect(
      await setRiderWaiverAction({ eventId, riderId: mine.id, done: true }),
    ).toHaveProperty("error.code", "conflict");
  });

  test("a guardian accepts in their own name, unless the event is 18 and over", async () => {
    const { eventId, bookingId, other } = await ownWaiverRide();
    await confirmRidePaymentAction({ eventId, bookingId });
    const token = tokenFor(other);
    const setAge = (minimum_age: number | null) =>
      service.from("events").update({ minimum_age }).eq("id", eventId);
    await setAge(21);
    expect((await accept(token, "Pat Parent")).error?.message).toBe(
      "RIDE_GUARDIAN_NOT_ALLOWED",
    );
    await setAge(null);
    expect((await accept(token, "Pat Parent")).error).toBeNull();
    expect((await only(eventId)).riders[1].waiverGuardianName).toBe(
      "Pat Parent",
    );
  });

  test("a registrant who accepted this version isn't asked again", async () => {
    const { eventId, bookingId, reg } = await ownWaiverRide({
      waiver_version: VERSION,
      waiver_accepted_at: "2026-12-01T00:00:00Z",
    });
    expect(
      await confirmRidePaymentAction({ eventId, bookingId }),
    ).toMatchObject({ waivers: { sent: 1 } });
    expect(tokenFor(reg.email)).toBe("");
    expect((await only(eventId)).riders[0].waiverCompletedAt).not.toBeNull();
  });

  test("replacing a rider ends the old link, clears the acceptance and asks the new one", async () => {
    const { eventId, bookingId, other, riders } = await ownWaiverRide();
    await confirmRidePaymentAction({ eventId, bookingId });
    const old = tokenFor(other);
    await accept(old);
    const cy = uniqueEmail(`ride-cy-${run}`);
    expect(
      await updateBookingRidersAction({
        eventId,
        bookingId,
        riders: [riders[0], { ...person("Cy"), email: cy }],
      }),
    ).toEqual({ success: true });
    await Promise.all(deferred);
    expect((await open(old)).error?.message).toBe("LINK_INVALID");
    expect((await only(eventId)).riders[1].waiverCompletedAt).toBeNull();
    expect((await open(tokenFor(cy))).data).toMatchObject({ rider_name: "Cy" });
  });

  test("a link dies with the confirmation, and nobody signed in can mint one", async () => {
    const { eventId, bookingId, other } = await ownWaiverRide();
    await confirmRidePaymentAction({ eventId, bookingId });
    const riderId = (await only(eventId)).riders[1].id;
    await undoRideConfirmationAction({ eventId, bookingId });
    expect((await accept(tokenFor(other))).error?.message).toBe("LINK_INVALID");
    for (const [fn, args] of [
      ["ride_waiver_recipients", { p_booking_id: bookingId }],
      [
        "issue_ride_waiver_link",
        { p_rider_id: riderId, p_token_hash: "a".repeat(64) },
      ],
    ] as const) {
      expect((await adminClient.rpc(fn, args)).error?.code).toBe("42501");
    }
  });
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

describe("seats added without the riders' details", () => {
  const stops = [
    { key: "union-square", label: "Union Square", address: "", departsAt: "" },
  ];

  async function stopEvent() {
    const eventId = await rideEvent();
    const { error } = await service
      .from("event_partner_rides")
      .update({
        stops: [
          {
            key: stops[0].key,
            label: stops[0].label,
            address: null,
            departs_at: null,
          },
        ],
      })
      .eq("event_id", eventId);
    if (error) throw error;
    return eventId;
  }

  const addBlank = (eventId: string, registrationId: string, paid: boolean) =>
    addRideBookingAction({
      eventId,
      registrationId,
      request: { seats: 2, riders: [], paymentMethod: "venmo" },
      detailsLater: true,
      paid,
      email: true,
    });

  test("already paid: confirmed at once, and the emailed link fills them in", async () => {
    const eventId = await stopEvent();
    const { id, email } = await registration(eventId);
    expect(await addBlank(eventId, id, true)).toEqual({
      success: true,
      email: "sent",
    });

    const row = await only(eventId);
    expect(row).toMatchObject({
      status: "confirmed",
      seats: 2,
      detailsMissing: true,
    });
    expect(row.confirmedByName).toBeTruthy();
    expect(row.instructionsSentAt).not.toBeNull();
    expect(row.lastRemindedAt).not.toBeNull();
    expect(row.riders.map((rider) => rider.name)).toEqual([null, null]);

    // One email, which doesn't ask for money already paid.
    expect(sentTo(email)).toHaveLength(1);
    const { text } = sentTo(email)[0];
    expect(text).not.toContain("Amount due");
    const token = /answers\?t=([^\s]+)/.exec(text)?.[1];
    expect(token).toBeTruthy();

    const { error } = await anonClient().rpc("update_ride_riders_by_token", {
      p_token_hash: hashConfirmationToken(decodeURIComponent(token!)),
      p_riders: [person("Ana", stops[0].key), person("Ben", stops[0].key)],
      p_ip_address: "203.0.113.77",
    });
    expect(error).toBeNull();
    expect((await only(eventId)).detailsMissing).toBe(false);
  });

  test("not paid: the seats are only held, and the email says how to pay", async () => {
    const eventId = await stopEvent();
    const { id, email } = await registration(eventId);
    expect(await addBlank(eventId, id, false)).toMatchObject({ email: "sent" });
    const row = await only(eventId);
    expect(row).toMatchObject({ status: "requested", detailsMissing: true });
    expect(row.instructionsSentAt).toBeNull();
    expect(sentTo(email)[0].text).toContain("Amount due: $90.00");
  });

  test("a refused booking isn't left behind, and view-only staff can't add one", async () => {
    const eventId = await stopEvent();
    const { id } = await registration(eventId);
    currentSupabase = await signInAs(SEEDED_USERS.volunteer);
    try {
      expect(await addBlank(eventId, id, true)).toHaveProperty(
        "error.code",
        "forbidden",
      );
    } finally {
      currentSupabase = adminClient;
    }
    expect((await loadEventRide(adminClient, eventId))?.bookings).toEqual([]);
  });
});

test("seats added as paid with every detail send the confirmation", async () => {
  const eventId = await rideEvent();
  const { id, email } = await registration(eventId);
  expect(
    await addRideBookingAction({
      eventId,
      registrationId: id,
      request: { seats: 1, riders: [person("Ana")], paymentMethod: "venmo" },
      paid: true,
      email: true,
    }),
  ).toEqual({ success: true, email: "sent", waivers: { sent: 0, failed: 0 } });
  expect((await only(eventId)).status).toBe("confirmed");
  expect(sentTo(email)).toHaveLength(1);
  expect(sentTo(email)[0].text).toContain(WAIVER_URL);
});
