// Integration test (#1992): grantEventAccessAction invites an address that
// already has an account -- staged, but with no sign-in link minted, since
// that link would be a session as the account (#759). Requires `bun run
// db:start && bun run db:reset` first; run via `bun run test:integration`.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  adminClient,
  createPublishedEvent,
  serviceRoleClient,
  uniqueEmail,
} from "../../../../../test/integration-setup";

mock.module("next/cache", () => ({ revalidatePath: () => {} }));
let currentSupabase: SupabaseClient = adminClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));
mock.module("server-only", () => ({}));

const { grantEventAccessAction } = await import("./access-actions");

let event: { id: string; cleanup: () => Promise<void> };
const createdUsers: string[] = [];

beforeAll(async () => {
  currentSupabase = adminClient;
  event = await createPublishedEvent();
});

afterAll(async () => {
  const service = serviceRoleClient();
  await service
    .from("pending_event_access_grants")
    .delete()
    .eq("event_id", event.id);
  await event.cleanup();
  for (const id of createdUsers) {
    await service.from("tenant_memberships").delete().eq("user_id", id);
    await service.auth.admin.deleteUser(id);
  }
});

async function invitedAt(email: string) {
  const { data } = await serviceRoleClient()
    .from("pending_event_access_grants")
    .select("invited_at")
    .eq("event_id", event.id)
    .eq("email", email)
    .single();
  return data?.invited_at ?? null;
}

describe("grantEventAccessAction: invites", () => {
  test("an address with no account is invited with a sign-in link", async () => {
    const email = uniqueEmail("event-access-new");
    const result = await grantEventAccessAction(
      event.id,
      { email },
      { level: "view", areas: ["details"] },
    );
    expect(result).toMatchObject({ success: true, linkable: true });
    expect(await invitedAt(email)).not.toBeNull();
  });

  test("an address with an account outside the organization is staged without a link", async () => {
    const email = uniqueEmail("event-access-existing");
    const { data, error } = await serviceRoleClient().auth.admin.createUser({
      email,
      password: "password123",
      email_confirm: true,
    });
    if (error) throw error;
    createdUsers.push(data.user!.id);

    const result = await grantEventAccessAction(
      event.id,
      { email },
      { level: "view", areas: ["details"] },
    );
    expect(result).toMatchObject({ success: true, linkable: false });
    expect(await invitedAt(email)).toBeNull();
  });
});
