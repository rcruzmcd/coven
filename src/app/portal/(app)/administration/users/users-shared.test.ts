import { describe, expect, test } from "bun:test";
import {
  pendingGrantStatus,
  pendingGrantsForEmail,
  type PendingGrant,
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
