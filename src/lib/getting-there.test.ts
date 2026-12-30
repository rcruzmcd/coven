import { describe, expect, test } from "bun:test";
import {
  carpoolQuestionIds,
  offersCarpools,
  openCarpoolQuestion,
  OWN_WAY,
  RIDE,
  travelSummaryRows,
  withTravelAnswer,
} from "./getting-there";
import type { RegistrationQuestion } from "./registration-questions";

const CARPOOL = { questionId: "carpool", ownWayOptionId: "none" };

function question(id: string, parents: string[] = []): RegistrationQuestion {
  return {
    id,
    kind: "single_choice",
    prompt: id,
    help: null,
    required: false,
    options: [],
    min_value: null,
    max_value: null,
    show_if:
      parents.length > 0
        ? { any: parents.map((p) => ({ question_id: p, option_ids: ["x"] })) }
        : null,
  };
}

describe("the event's carpool columns", () => {
  const named = {
    carpools_enabled: true,
    carpool_open: true,
    carpool_question_id: "carpool",
    carpool_own_way_option_id: "none",
  };

  test("name a question only while carpool is open", () => {
    expect(openCarpoolQuestion(named)).toEqual(CARPOOL);
    expect(openCarpoolQuestion({ ...named, carpool_open: false })).toBeNull();
    expect(openCarpoolQuestion({ carpools_enabled: true })).toBeNull();
  });

  test("offer carpools when organized and not closed", () => {
    expect(offersCarpools(named)).toBe(true);
    expect(offersCarpools({ ...named, carpool_open: false })).toBe(false);
    expect(offersCarpools({ ...named, carpools_enabled: false })).toBe(false);
  });
});

describe("carpoolQuestionIds", () => {
  test("follows conditions through, and leaves the rest", () => {
    const questions = [
      question("diet"),
      question("carpool"),
      question("seats", ["carpool"]),
      question("luggage", ["seats"]),
      question("allergy", ["diet"]),
    ];
    expect([...carpoolQuestionIds(questions, CARPOOL)]).toEqual([
      "carpool",
      "seats",
      "luggage",
    ]);
    expect(carpoolQuestionIds(questions, null).size).toBe(0);
  });
});

describe("withTravelAnswer", () => {
  test("the ride and their own way both answer it as no carpool", () => {
    for (const choice of [RIDE, OWN_WAY]) {
      expect(withTravelAnswer({ a: "b" }, CARPOOL, choice)).toEqual({
        a: "b",
        carpool: "none",
      });
    }
    expect(withTravelAnswer({}, CARPOOL, "drive")).toEqual({
      carpool: "drive",
    });
  });

  test("answers nothing before a choice, or without a question", () => {
    expect(withTravelAnswer({}, CARPOOL, "")).toEqual({});
    expect(withTravelAnswer({}, null, OWN_WAY)).toEqual({});
  });
});

test("the summary names an option by its label", () => {
  const rows = (choice: string) =>
    travelSummaryRows({
      choice,
      offer: null,
      ride: null,
      carpoolOptions: [{ id: "drive", label: "I can drive" }],
    });
  expect(rows("drive")).toEqual([{ label: "How", value: "I can drive" }]);
  expect(rows("")).toEqual([]);
});
