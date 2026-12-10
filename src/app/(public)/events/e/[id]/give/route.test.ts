import { beforeEach, describe, expect, mock, test } from "bun:test";

let rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
let sectionVisible = true;
const rpcCalls: unknown[][] = [];

class NotFound extends Error {}
mock.module("next/navigation", () => ({
  notFound: () => {
    throw new NotFound("NEXT_NOT_FOUND");
  },
}));
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: async (...args: unknown[]) => {
      rpcCalls.push(args);
      return rpcResult;
    },
  }),
}));
mock.module("@/lib/page-visibility", () => ({
  isPageVisible: async () => sectionVisible,
}));

const { GET } = await import("./route");

const ID = "00000000-0000-4000-8000-000000000001";

function get() {
  return GET(new Request(`https://www.example.org/events/e/${ID}/give`), {
    params: Promise.resolve({ id: ID }),
  });
}

describe("GET /events/e/[id]/give (#1953)", () => {
  beforeEach(() => {
    rpcResult = { data: null, error: null };
    sectionVisible = true;
    rpcCalls.length = 0;
  });

  test("302s to the event's giving link, uncached", async () => {
    rpcResult = { data: "https://giving.example.org/winter", error: null };
    const response = await get();

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://giving.example.org/winter",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rpcCalls[0]).toEqual([
      "public_event_giving_url",
      { p_event_id: ID },
    ]);
  });

  test("404s when the event has no open link", async () => {
    await expect(get()).rejects.toBeInstanceOf(NotFound);
  });

  test("404s on a database error, such as a malformed id", async () => {
    rpcResult = { data: null, error: { message: "invalid input syntax" } };
    await expect(get()).rejects.toBeInstanceOf(NotFound);
  });

  test("404s rather than redirect to a URL a public page wouldn't link to", async () => {
    rpcResult = { data: "javascript:alert(1)", error: null };
    await expect(get()).rejects.toBeInstanceOf(NotFound);
  });

  test("404s when the Events section is hidden, before reading anything", async () => {
    sectionVisible = false;
    rpcResult = { data: "https://giving.example.org/winter", error: null };
    await expect(get()).rejects.toBeInstanceOf(NotFound);
    expect(rpcCalls).toHaveLength(0);
  });
});
