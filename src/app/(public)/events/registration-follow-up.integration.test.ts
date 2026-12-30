// Integration test for the questions asked after registering (#2017), against
// the real RPCs on a local Supabase stack: answers land on the registration
// and its person for a day, signed in or not, and skipping leaves both alone.
// Requires `bun run db:start && bun run db:reset`; run via
// `bun run test:integration`.
import { afterAll, expect, mock, test } from "bun:test";
import {
  SEEDED_USERS,
  adminClient,
  anonClient,
  createPublishedEvent,
  seededTenantId,
  serviceRoleClient,
  signInAs,
  uniqueEmail,
  uniqueIp,
} from "../../../../test/integration-setup";

mock.module("next/cache", () => ({ revalidatePath: () => {} }));
mock.module("server-only", () => ({}));
let currentIp = uniqueIp();
mock.module("@/lib/get-client-ip", () => ({
  getClientIp: async () => currentIp,
}));
let client = anonClient();
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => client,
}));

const { saveRegistrationFollowUpAction } =
  await import("./registration-follow-up-actions");

const service = serviceRoleClient();
const tenantId = await seededTenantId();
const fixture = await createPublishedEvent({ name: "Follow-up questions" });
const emails: string[] = [];
const questionId = crypto.randomUUID();
const inserted = await service.from("person_questions").insert({
  id: questionId,
  tenant_id: tenantId,
  kind: "number",
  prompt: "Household size (follow-up)",
  required: false,
  ask_after_registration: true,
  sort_order: 999,
});
if (inserted.error) throw inserted.error;

afterAll(async () => {
  await fixture.cleanup();
  if (emails.length) await service.from("people").delete().in("email", emails);
  await service.from("person_questions").delete().eq("id", questionId);
});

async function register() {
  currentIp = uniqueIp();
  const email = uniqueEmail("follow-up");
  emails.push(email);
  const { data, error } = await anonClient().rpc("register_for_event", {
    p_event_id: fixture.id,
    p_name: "Follow-up Registrant",
    p_email: email,
    p_phone: null,
    p_party_size: 1,
    p_notes: null,
    p_ip_address: currentIp,
  } as never);
  if (error) throw error;
  return String(data);
}

async function stored(registrationId: string) {
  const { data, error } = await service
    .from("event_registrations")
    .select("attended_before, person_id")
    .eq("id", registrationId)
    .single();
  if (error) throw error;
  const answers = await service
    .from("person_answers")
    .select("value")
    .eq("person_id", data.person_id!)
    .eq("question_id", questionId);
  return {
    attendedBefore: data.attended_before,
    answer: answers.data?.[0]?.value ?? null,
  };
}

function form(attendedBefore: string, answers: Record<string, unknown> = {}) {
  const formData = new FormData();
  formData.set("attendedBefore", attendedBefore);
  formData.set("profileAnswers", JSON.stringify(answers));
  return formData;
}

test("saves both kinds of answer to the registration's own person", async () => {
  const [mine, other] = [await register(), await register()];
  expect(
    await saveRegistrationFollowUpAction(mine, form("no", { [questionId]: 3 })),
  ).toEqual({ success: true });
  expect(await stored(mine)).toEqual({ attendedBefore: false, answer: 3 });
  expect(await stored(other)).toEqual({ attendedBefore: null, answer: null });
});

test("saves the same way for a signed-in caller", async () => {
  const registrationId = await register();
  client = (await signInAs(SEEDED_USERS.volunteer)) as typeof client;
  try {
    expect(
      await saveRegistrationFollowUpAction(registrationId, form("yes")),
    ).toEqual({ success: true });
  } finally {
    client = anonClient();
  }
  expect((await stored(registrationId)).attendedBefore).toBe(true);
});

test("an unanswered question leaves an earlier answer alone", async () => {
  const registrationId = await register();
  await saveRegistrationFollowUpAction(registrationId, form("yes"));
  expect(
    await saveRegistrationFollowUpAction(registrationId, form("")),
  ).toEqual({ success: true });
  expect((await stored(registrationId)).attendedBefore).toBe(true);
});

test("refuses an unknown registration and a day-old one alike", async () => {
  const registrationId = await register();
  const aged = await service
    .from("event_registrations")
    .update({ created_at: new Date(Date.now() - 2 * 86400000).toISOString() })
    .eq("id", registrationId);
  if (aged.error) throw aged.error;

  const old = await saveRegistrationFollowUpAction(registrationId, form("yes"));
  const unknown = await saveRegistrationFollowUpAction(
    crypto.randomUUID(),
    form("yes"),
  );
  expect(old).toHaveProperty("error");
  expect(unknown).toEqual(old);
  expect((await stored(registrationId)).attendedBefore).toBeNull();
});

test("the setting is off by default and changed only by events:manage", async () => {
  const onForm = async () =>
    (
      await anonClient()
        .from("public_registration_settings")
        .select("profile_questions_on_form")
        .single()
    ).data?.profile_questions_on_form;
  const set = (caller: typeof adminClient, enabled: boolean) =>
    caller.rpc("set_registration_profile_questions_on_form", {
      p_enabled: enabled,
    });

  expect(await onForm()).toBe(false);
  try {
    expect((await set(adminClient, true)).error).toBeNull();
    expect(await onForm()).toBe(true);
    const volunteer = await signInAs(SEEDED_USERS.volunteer);
    expect((await set(volunteer, false)).error?.message).toBe(
      "PERMISSION_DENIED",
    );
    expect(await onForm()).toBe(true);
  } finally {
    await service
      .from("app_settings")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("key", "registration.profile_questions_on_form");
  }
});
