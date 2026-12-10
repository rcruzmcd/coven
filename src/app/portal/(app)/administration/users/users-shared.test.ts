import { describe, expect, test } from "bun:test";
import {
  eventGrantsByUser,
  matchesUserAccessFilter,
  pendingGrantStatus,
  pendingGrantsForEmail,
  type PendingGrant,
  type TenantEventAccessEntry,
} from "./users-shared";

function grant(overrides: Partial<PendingGrant> = {}): PendingGrant {
  return {
    id: "g1",
    email: "robin@example.test",
    name: null,
    status: "pending",
    expires_at: null,
    created_at: "2026-11-01T00:00:00.000Z",
    invited_at: null,
    roles: { name: "volunteer" },
    ...overrides,
  };
}

describe("pendingGrantStatus", () => {
  const now = new Date("2026-12-01T00:00:00.000Z");

  test("reads expiry live, since it is not a stored status", () => {
    expect(pendingGrantStatus(grant(), now)).toBe("Pending");
    expect(
      pendingGrantStatus(grant({ expires_at: "2026-12-02T00:00:00Z" }), now),
    ).toBe("Pending");
    expect(
      pendingGrantStatus(grant({ expires_at: "2026-11-30T00:00:00Z" }), now),
    ).toBe("Expired");
  });

  test("a claimed or revoked grant says so whatever its expiry", () => {
    const past = { expires_at: "2020-01-01T00:00:00Z" };
    expect(pendingGrantStatus(grant({ ...past, status: "claimed" }), now)).toBe(
      "Claimed",
    );
    expect(pendingGrantStatus(grant({ ...past, status: "revoked" }), now)).toBe(
      "Revoked",
    );
  });
});

// #1978: the grants a person record shows.
describe("pendingGrantsForEmail", () => {
  test("matches the address as the claim does, ignoring case and spaces", () => {
    const mine = grant({ email: "Robin@Example.test " });
    const other = grant({ id: "g2", email: "someone@example.test" });
    expect(pendingGrantsForEmail(" robin@example.TEST", [mine, other])).toEqual(
      [mine],
    );
  });

  test("leaves out grants that can no longer be claimed or revoked", () => {
    const claimed = grant({ id: "g2", status: "claimed" });
    const revoked = grant({ id: "g3", status: "revoked" });
    const expired = grant({ id: "g4", expires_at: "2020-01-01T00:00:00Z" });
    expect(
      pendingGrantsForEmail("robin@example.test", [claimed, revoked, expired]),
    ).toEqual([expired]);
  });

  test("a record with no email has none", () => {
    expect(pendingGrantsForEmail(null, [grant()])).toEqual([]);
    expect(pendingGrantsForEmail("  ", [grant()])).toEqual([]);
  });
});

function access(
  overrides: Partial<TenantEventAccessEntry> = {},
): TenantEventAccessEntry {
  return {
    kind: "grant",
    id: "a1",
    event_id: "e1",
    event_name: "Spring fair",
    event_starts_at: "2027-04-01T15:00:00.000Z",
    user_id: "u1",
    email: "guest@example.test",
    name: null,
    level: "view",
    areas: ["details"],
    granted_by_name: null,
    created_at: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("eventGrantsByUser", () => {
  test("groups grants by account and leaves invites out", () => {
    const byUser = eventGrantsByUser([
      access({ id: "a1", user_id: "u1" }),
      access({ id: "a2", user_id: "u1", event_id: "e2" }),
      access({ id: "a3", user_id: "u2" }),
      access({ id: "i1", kind: "invite", user_id: null }),
    ]);
    expect(byUser.get("u1")?.map((entry) => entry.id)).toEqual(["a1", "a2"]);
    expect(byUser.get("u2")?.map((entry) => entry.id)).toEqual(["a3"]);
    expect(byUser.size).toBe(2);
  });
});

describe("matchesUserAccessFilter", () => {
  const withRole = { roles: ["volunteer"] };
  const noRole = { roles: [] };

  test("all matches everyone", () => {
    expect(matchesUserAccessFilter(noRole, 0, "all")).toBe(true);
  });

  test("has roles ignores event grants", () => {
    expect(matchesUserAccessFilter(withRole, 2, "roles")).toBe(true);
    expect(matchesUserAccessFilter(noRole, 2, "roles")).toBe(false);
  });

  test("event access only is grants and no role", () => {
    expect(matchesUserAccessFilter(noRole, 1, "event_only")).toBe(true);
    expect(matchesUserAccessFilter(withRole, 1, "event_only")).toBe(false);
    expect(matchesUserAccessFilter(noRole, 0, "event_only")).toBe(false);
  });

  test("no access is neither", () => {
    expect(matchesUserAccessFilter(noRole, 0, "none")).toBe(true);
    expect(matchesUserAccessFilter(noRole, 1, "none")).toBe(false);
    expect(matchesUserAccessFilter(withRole, 0, "none")).toBe(false);
  });
});
