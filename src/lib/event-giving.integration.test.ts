import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  adminClient,
  anonClient,
  createPublishedEvent,
  SEEDED_USERS,
  signInAs,
} from "../../test/integration-setup";

/**
 * #1952. What the database guarantees whatever the client sent: who may set
 * an event's giving link, which URLs it refuses, and that `anon` never reads
 * a share-only link through `public_events`.
 */

const URL = "https://giving.example.org/winter-swap";

let event: Awaited<ReturnType<typeof createPublishedEvent>>;

beforeAll(async () => {
  event = await createPublishedEvent();
});

afterAll(async () => {
  await event.cleanup();
});

async function setGiving(
  client: Awaited<typeof adminClient>,
  overrides: Partial<{
    p_url: string;
    p_provider_label: string;
    p_visibility: string;
    p_goal: number;
    p_ends_on: string;
  }> = {},
) {
  return client.rpc("set_event_giving", {
    p_event_id: event.id,
    p_url: URL,
    p_provider_label: "Example Giving",
    p_visibility: "share_only",
    ...overrides,
  });
}

async function publicGiving() {
  const { data, error } = await anonClient()
    .from("public_events")
    .select("giving_url, giving_provider_label, giving_goal, giving_ends_on")
    .eq("id", event.id)
    .single();
  if (error) throw error;
  return data;
}

function isoDay(offsetDays: number) {
  return new Date(Date.now() + offsetDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

describe("set_event_giving", () => {
  test("is refused without finance:manage, even to an event manager", async () => {
    const { error } = await setGiving(await signInAs(SEEDED_USERS.coordinator));
    expect(error?.message).toBe("PERMISSION_DENIED");
  });

  test("refuses an invalid or javascript: URL at the database", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);
    for (const url of [
      "javascript:alert(1)",
      "http://giving.example.org/x",
      "https://localhost/x",
      "https://user:pass@giving.example.org/x",
      "https://giving.example.org/has space",
    ]) {
      const { error } = await setGiving(finance, { p_url: url });
      expect(error?.message, url).toBe("GIVING_URL_INVALID");
    }
  });

  test("a raw update cannot write a bad URL or bypass finance:manage", async () => {
    // The check constraint holds for anyone, the admin included.
    const bad = await adminClient
      .from("events")
      .update({ giving_url: "javascript:alert(1)" })
      .eq("id", event.id);
    expect(bad.error).not.toBeNull();

    // An event manager without finance:manage passes the update policy but
    // not the trigger.
    const coordinator = await signInAs(SEEDED_USERS.coordinator);
    const raw = await coordinator
      .from("events")
      .update({ giving_url: URL })
      .eq("id", event.id);
    expect(raw.error?.message).toBe("PERMISSION_DENIED");
  });

  test("anon cannot read a share-only link; a public one is readable until its end date", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);

    expect((await setGiving(finance, { p_goal: 1500 })).error).toBeNull();
    expect(await publicGiving()).toEqual({
      giving_url: null,
      giving_provider_label: null,
      giving_goal: null,
      giving_ends_on: null,
    });

    const endsOn = isoDay(7);
    expect(
      (
        await setGiving(finance, {
          p_visibility: "public",
          p_goal: 1500,
          p_ends_on: endsOn,
        })
      ).error,
    ).toBeNull();
    expect(await publicGiving()).toEqual({
      giving_url: URL,
      giving_provider_label: "Example Giving",
      giving_goal: 1500,
      giving_ends_on: endsOn,
    });

    expect(
      (
        await setGiving(finance, {
          p_visibility: "public",
          p_ends_on: isoDay(-2),
        })
      ).error,
    ).toBeNull();
    expect((await publicGiving()).giving_url).toBeNull();
  });

  test("an empty URL clears the whole block", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);
    expect((await setGiving(finance, { p_url: "" })).error).toBeNull();
    const { data } = await adminClient
      .from("events")
      .select(
        "giving_url, giving_provider_label, giving_goal, giving_ends_on, giving_visibility",
      )
      .eq("id", event.id)
      .single();
    expect(data).toEqual({
      giving_url: null,
      giving_provider_label: null,
      giving_goal: null,
      giving_ends_on: null,
      giving_visibility: "share_only",
    });
  });
});

/**
 * #1953. What `/events/e/[id]/give` may redirect to: a share-only link is
 * served to anyone holding the id, and nothing is served for an unset link,
 * an event that isn't public, or a giving window that has closed.
 */
describe("public_event_giving_url", () => {
  async function giveUrl(eventId: string) {
    const { data, error } = await anonClient().rpc("public_event_giving_url", {
      p_event_id: eventId,
    });
    if (error) throw error;
    return data;
  }

  test("null for an event with no giving link", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);
    expect((await setGiving(finance, { p_url: "" })).error).toBeNull();
    expect(await giveUrl(event.id)).toBeNull();
  });

  test("serves a share-only link, which public_events withholds", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);
    expect(
      (await setGiving(finance, { p_ends_on: isoDay(3) })).error,
    ).toBeNull();
    expect((await publicGiving()).giving_url).toBeNull();
    expect(await giveUrl(event.id)).toBe(URL);
  });

  test("null once the end date has passed", async () => {
    const finance = await signInAs(SEEDED_USERS.finance);
    expect(
      (await setGiving(finance, { p_ends_on: isoDay(-2) })).error,
    ).toBeNull();
    expect(await giveUrl(event.id)).toBeNull();
  });

  test("null for an event that isn't public", async () => {
    const hidden = await createPublishedEvent({ visibility: "private" });
    try {
      const finance = await signInAs(SEEDED_USERS.finance);
      const { error } = await finance.rpc("set_event_giving", {
        p_event_id: hidden.id,
        p_url: URL,
        p_provider_label: "Example Giving",
        p_visibility: "public",
      });
      expect(error).toBeNull();
      expect(await giveUrl(hidden.id)).toBeNull();
    } finally {
      await hidden.cleanup();
    }
  });
});
