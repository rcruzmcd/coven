// Integration test: giving portal access from a person record (#1978), end to
// end against a real local Supabase stack -- the claim and the link it leads to
// are database behaviour no mock can stand in for. Requires
// `bun run db:start && bun run db:reset` first; run via
// `bun run test:integration`. Not picked up by `bun run test`.
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SEEDED_USERS,
  adminClient,
  createPerson,
  serviceRoleClient,
  signIn,
  signInAs,
  uniqueEmail,
} from "../../../../../../test/integration-setup";

mock.module("next/cache", () => ({ revalidatePath: mock(() => {}) }));

let currentSupabase: SupabaseClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));

const { assignRoleAction, createPendingGrantAction, listPendingGrantsAction } =
  await import("../../administration/users/actions");
const { pendingGrantsForEmail } =
  await import("../../administration/users/users-shared");

const service = serviceRoleClient();
const DENIED = { error: "You don't have permission to perform this action." };

const cleanups: Array<() => Promise<void>> = [];
const createdUsers: string[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  // Accounts last: people.auth_user_id references them, and the claim writes
  // audit rows in the new account's name (audit_log.actor_id has no cascade).
  // Nothing outlives the test, so the seeded users stay on
  // auth.admin.listUsers()'s first page.
  while (createdUsers.length) {
    const userId = createdUsers.pop()!;
    await service
      .from("audit_log")
      .update({ actor_id: null })
      .eq("actor_id", userId);
    await service.from("user_roles").delete().eq("user_id", userId);
    await service.from("tenant_memberships").delete().eq("user_id", userId);
    const { error } = await service.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
});

async function createAccount(email: string) {
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: "password123",
    email_confirm: true,
  });
  if (error) throw error;
  createdUsers.push(data.user!.id);
  return data.user!.id;
}

async function roleNamesFor(userId: string) {
  const { data, error } = await service
    .from("user_roles")
    .select("roles(name)")
    .eq("user_id", userId);
  if (error) throw error;
  return (data ?? []).map(
    (row) => (row.roles as unknown as { name: string }).name,
  );
}

describe("giving portal access from a person record", () => {
  test("a grant staged from the record is claimed at sign-in, linking the account to that record", async () => {
    currentSupabase = await signInAs(SEEDED_USERS.admin);
    const email = uniqueEmail("person-grant");
    const person = await createPerson({ email });
    cleanups.push(async () => {
      await service.from("people").delete().eq("id", person.id);
    });

    const staged = await createPendingGrantAction(
      email,
      "volunteer",
      "Person Grant",
    );
    if (!("id" in staged)) throw new Error(JSON.stringify(staged));
    cleanups.push(async () => {
      await service.from("pending_role_grants").delete().eq("id", staged.id);
    });

    // What the card shows, and what Administration's Pending access lists:
    // the same row.
    const listed = await listPendingGrantsAction();
    if (!("data" in listed)) throw new Error(listed.error);
    expect(
      pendingGrantsForEmail(email, listed.data).map((grant) => grant.id),
    ).toEqual([staged.id]);

    // First sign-in, as the auth callback runs it.
    const userId = await createAccount(email);
    const invitee = await signIn(email);
    const { error: claimError } = await invitee.rpc(
      "claim_pending_role_grants",
    );
    expect(claimError).toBeNull();
    expect(await roleNamesFor(userId)).toEqual(["volunteer"]);

    const { data: ensured, error: ensureError } = await invitee.rpc(
      "ensure_current_person",
    );
    expect(ensureError).toBeNull();
    expect((ensured as { person_id: string }[])[0]?.person_id).toBe(person.id);

    const { data: row } = await service
      .from("people")
      .select("auth_user_id")
      .eq("id", person.id)
      .single();
    expect(row?.auth_user_id).toBe(userId);

    const { data: grantRow } = await service
      .from("pending_role_grants")
      .select("status, claimed_by")
      .eq("id", staged.id)
      .single();
    expect(grantRow).toEqual({ status: "claimed", claimed_by: userId });
  });

  test("a website account is given a role on the account it already has", async () => {
    currentSupabase = await signInAs(SEEDED_USERS.admin);
    const email = uniqueEmail("person-website");
    const userId = await createAccount(email);
    const person = await createPerson({ email });
    cleanups.push(async () => {
      await service.from("people").delete().eq("id", person.id);
    });
    await adminClient
      .from("people")
      .update({ auth_user_id: userId })
      .eq("id", person.id);

    expect(await assignRoleAction(userId, "volunteer")).toEqual({
      success: true,
    });
    expect(await roleNamesFor(userId)).toEqual(["volunteer"]);

    const { data } = await adminClient
      .from("people_with_roles")
      .select("has_portal_access")
      .eq("id", person.id)
      .single();
    expect(data?.has_portal_access).toBe(true);
  });

  test("without administration:manage, staging and assigning are refused", async () => {
    currentSupabase = await signInAs(SEEDED_USERS.coordinator);
    const email = uniqueEmail("person-denied");
    const userId = await createAccount(email);

    expect(await createPendingGrantAction(email, "volunteer", "")).toEqual(
      DENIED,
    );
    expect(await assignRoleAction(userId, "volunteer")).toEqual(DENIED);
    expect(await roleNamesFor(userId)).toEqual([]);
    const { data } = await service
      .from("pending_role_grants")
      .select("id")
      .eq("email", email);
    expect(data ?? []).toHaveLength(0);
  });
});
