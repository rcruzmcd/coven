// Integration test (#2016): an event's carpool question, open and closed, as
// the public reads it, as registering and changing answers are held to it, and
// what editing the question does to it.
// Requires `bun run db:start && bun run db:reset`; run via
// `bun run test:integration`.
import { afterAll, describe, expect, test } from "bun:test";
import { mintConfirmationToken } from "@/lib/notifications/notification-email-token";
import {
  adminClient,
  anonClient,
  createPublishedEvent,
  serviceRoleClient,
  uniqueEmail,
  uniqueIp,
} from "../../../../test/integration-setup";

const service = serviceRoleClient();
const anon = anonClient();
const cleanups: (() => PromiseLike<unknown>)[] = [];

async function must<T extends { error: unknown }>(result: PromiseLike<T>) {
  const settled = await result;
  if (settled.error) throw settled.error;
  return settled;
}

const id = () => crypto.randomUUID();

/** Diet, the carpool question, its follow-up, and one with two ways to show. */
async function carpoolEvent(open: boolean) {
  const event = await createPublishedEvent({ name: "Getting there" });
  cleanups.push(event.cleanup);
  const ids = {
    diet: id(),
    vegan: id(),
    meat: id(),
    carpool: id(),
    none: id(),
    need: id(),
    drive: id(),
    seats: id(),
    either: id(),
  };
  const questions = [
    {
      id: ids.diet,
      kind: "single_choice",
      prompt: "Diet",
      options: [
        { id: ids.vegan, label: "Vegan" },
        { id: ids.meat, label: "Meat" },
      ],
    },
    {
      id: ids.carpool,
      kind: "single_choice",
      prompt: "Carpool?",
      required: true,
      options: [
        { id: ids.none, label: "No thanks" },
        { id: ids.need, label: "I need a ride" },
        { id: ids.drive, label: "I can drive" },
      ],
    },
    {
      id: ids.seats,
      kind: "number",
      prompt: "Seats",
      required: true,
      show_if: { question_id: ids.carpool, option_ids: [ids.drive] },
    },
    {
      id: ids.either,
      kind: "short_text",
      prompt: "Snacks",
      show_if: {
        any: [
          { question_id: ids.carpool, option_ids: [ids.drive] },
          { question_id: ids.diet, option_ids: [ids.vegan] },
        ],
      },
    },
  ];
  const save = (next: unknown[]) =>
    adminClient.rpc("save_event_registration_questions", {
      p_event_id: event.id,
      p_questions: next,
    });
  await must(save(questions));
  const set = (values: Record<string, unknown>) =>
    adminClient.from("events").update(values).eq("id", event.id);
  await must(
    set({
      registration_enabled: true,
      carpools_enabled: true,
      carpool_open: open,
      carpool_question_id: ids.carpool,
      carpool_own_way_option_id: ids.none,
    }),
  );
  return { eventId: event.id as string, ids, questions, save, set };
}

function register(eventId: string, answers: Record<string, unknown> | null) {
  return anon.rpc("register_for_event", {
    p_event_id: eventId,
    p_name: "Getting There",
    p_email: uniqueEmail("getting-there"),
    p_phone: null,
    p_party_size: 1,
    p_notes: null,
    p_ip_address: uniqueIp(),
    p_answers: answers,
  });
}

async function asked(eventId: string) {
  const { data } = await must(
    anon
      .from("public_event_registration_questions")
      .select("prompt")
      .eq("event_id", eventId)
      .order("sort_order"),
  );
  return (data ?? []).map((row) => row.prompt);
}

async function registered(eventId: string) {
  const { data } = await must(
    service
      .from("event_registrations")
      .select("id, answers:event_registration_answers(prompt_as_shown)")
      .eq("event_id", eventId)
      .order("created_at"),
  );
  return (data ?? []).map((row) => ({
    id: row.id as string,
    answers: row.answers.map((answer) => answer.prompt_as_shown).sort(),
  }));
}

async function link(registrationId: string) {
  const { hash } = mintConfirmationToken();
  await must(
    service.rpc("issue_registration_answer_link", {
      p_registration_id: registrationId,
      p_token_hash: hash,
      p_source: "confirmation",
    }),
  );
  return {
    questions: async () => {
      const { data } = await must(
        anon.rpc("get_registration_answer_request", {
          p_token_hash: hash,
          p_ip_address: uniqueIp(),
        }),
      );
      return data.questions.map((q: { prompt: string }) => q.prompt);
    },
    save: (answers: Record<string, unknown>) =>
      anon.rpc("submit_registration_answers_by_token", {
        p_token_hash: hash,
        p_answers: answers,
        p_ip_address: uniqueIp(),
      }),
    carpool: async () => {
      const { data } = await must(
        anon.rpc("registration_carpool_by_token", {
          p_token_hash: hash,
          p_ip_address: uniqueIp(),
        }),
      );
      return data;
    },
  };
}

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

describe("carpool closed", () => {
  test("is neither shown nor required, and a stale request is refused", async () => {
    const { eventId, ids } = await carpoolEvent(false);
    // "Snacks" has another way to be shown.
    expect(await asked(eventId)).toEqual(["Diet", "Snacks"]);

    expect((await register(eventId, null)).error).toBeNull();
    // Their own way is what they get anyway.
    expect(
      (await register(eventId, { [ids.carpool]: ids.none })).error,
    ).toBeNull();
    const stale = await register(eventId, {
      [ids.carpool]: ids.drive,
      [ids.seats]: 3,
    });
    expect(stale.error?.message).toBe("CARPOOL_CLOSED");
    expect((await registered(eventId)).map((row) => row.answers)).toEqual([
      [],
      [],
    ]);
  });

  test("the registrant's link leaves it and the carpool card out", async () => {
    const { eventId, ids } = await carpoolEvent(false);
    await must(register(eventId, null));
    const [row] = await registered(eventId);
    const mine = await link(row.id);
    expect(await mine.questions()).toEqual(["Diet", "Snacks"]);
    expect(await mine.carpool()).toBeNull();
    expect((await mine.save({ [ids.diet]: ids.vegan })).error).toBeNull();
  });
});

describe("opening and closing", () => {
  test("opening asks from then on, and changes nobody", async () => {
    const { eventId, ids, set } = await carpoolEvent(false);
    await must(register(eventId, { [ids.diet]: ids.meat }));
    const before = await registered(eventId);

    await must(set({ carpool_open: true }));
    expect(await registered(eventId)).toEqual(before);
    expect(await asked(eventId)).toEqual([
      "Diet",
      "Carpool?",
      "Seats",
      "Snacks",
    ]);
    expect((await register(eventId, null)).error?.message).toBe(
      "EVENT_ANSWERS_REQUIRED",
    );

    // Whoever is already registered answers through their link.
    const mine = await link(before[0].id);
    expect(await mine.questions()).toContain("Carpool?");
    expect(await mine.carpool()).not.toBeNull();
    await must(mine.save({ [ids.carpool]: ids.need }));
    expect((await registered(eventId))[0].answers).toEqual(["Carpool?"]);
  });

  test("closing keeps an answer, and its owner can still change it", async () => {
    const { eventId, ids, set } = await carpoolEvent(true);
    await must(register(eventId, { [ids.carpool]: ids.drive, [ids.seats]: 2 }));
    await must(set({ carpool_open: false }));
    const [row] = await registered(eventId);
    expect(row.answers).toEqual(["Carpool?", "Seats"]);

    const mine = await link(row.id);
    expect(await mine.questions()).toContain("Seats");
    await must(mine.save({ [ids.carpool]: ids.need }));
    expect((await registered(eventId))[0].answers).toEqual(["Carpool?"]);
  });

  test("staff can record an answer while it is closed", async () => {
    const { eventId, ids } = await carpoolEvent(false);
    await must(register(eventId, null));
    const [row] = await registered(eventId);
    await must(
      adminClient.rpc("set_registration_answers", {
        p_registration_id: row.id,
        p_answers: { [ids.carpool]: ids.need },
      }),
    );
    expect((await registered(eventId))[0].answers).toEqual(["Carpool?"]);
  });
});

describe("which question it is", () => {
  test("is a single choice of this event, asked of everybody, with its option", async () => {
    const { ids, set } = await carpoolEvent(true);
    const other = await carpoolEvent(true);
    for (const [question, option] of [
      [ids.seats, ids.none],
      [ids.diet, ids.none],
      [other.ids.carpool, other.ids.none],
    ]) {
      const { error } = await set({
        carpool_question_id: question,
        carpool_own_way_option_id: option,
      });
      expect(error?.message).toBe("CARPOOL_QUESTION_INVALID");
    }
    // One without the other.
    expect(
      (await set({ carpool_own_way_option_id: null })).error,
    ).not.toBeNull();
  });

  test("an edit that would break it is refused; removing it clears it", async () => {
    const { eventId, ids, questions, save } = await carpoolEvent(false);
    const reworded = questions.map((q) =>
      q.id === ids.carpool ? { ...q, prompt: "Share a car?" } : q,
    );
    await must(save(reworded));
    expect(await asked(eventId)).toEqual(["Diet", "Snacks"]);

    const withoutOwnWay = questions.map((q) =>
      q.id === ids.carpool
        ? { ...q, options: q.options?.filter((o) => o.id !== ids.none) }
        : q,
    );
    expect((await save(withoutOwnWay)).error?.message).toBe(
      "CARPOOL_QUESTION_IN_USE",
    );

    await must(save([questions[0]]));
    const { data } = await must(
      adminClient
        .from("events")
        .select("carpool_question_id, carpool_own_way_option_id")
        .eq("id", eventId)
        .single(),
    );
    expect(data).toEqual({
      carpool_question_id: null,
      carpool_own_way_option_id: null,
    });
  });
});
