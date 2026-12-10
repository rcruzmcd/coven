import { describe, expect, test } from "bun:test";
import {
  eventGivingIsOpen,
  formatEventGivingEndsOn,
  formatEventGivingGoal,
  parseEventGivingGoal,
  publicEventGiving,
} from "./event-giving";

describe("parseEventGivingGoal", () => {
  test("blank is no goal", () => {
    expect(parseEventGivingGoal("  ")).toBeNull();
  });
  test("takes whole amounts, cents, $ and commas", () => {
    expect(parseEventGivingGoal("1500")).toBe(1500);
    expect(parseEventGivingGoal("$1,500.50")).toBe(1500.5);
  });
  test("refuses zero, negatives, fractions of a cent and words", () => {
    for (const raw of ["0", "-5", "1.005", "lots", "1e3"]) {
      expect(parseEventGivingGoal(raw), raw).toBe("invalid");
    }
  });
});

describe("eventGivingIsOpen", () => {
  test("no end date is always open", () => {
    expect(eventGivingIsOpen(null, "UTC")).toBe(true);
  });
  test("the end date is the last day, in the event's zone", () => {
    const zone = "America/Los_Angeles";
    // 10pm on the 20th in Los Angeles.
    expect(
      eventGivingIsOpen("2026-12-20", zone, new Date("2026-12-21T06:00Z")),
    ).toBe(true);
    expect(
      eventGivingIsOpen("2026-12-20", zone, new Date("2026-12-21T09:00Z")),
    ).toBe(false);
  });
});

describe("publicEventGiving", () => {
  const row = {
    giving_url: " https://giving.example.org/x ",
    giving_provider_label: " Example ",
    giving_goal: "250.00",
    giving_ends_on: null,
    timezone: "UTC",
  };
  test("trims and parses what the view returns", () => {
    expect(publicEventGiving(row)).toEqual({
      url: "https://giving.example.org/x",
      providerLabel: "Example",
      goal: 250,
      endsOn: null,
    });
  });
  test("null without a usable link", () => {
    expect(publicEventGiving({ ...row, giving_url: null })).toBeNull();
    expect(
      publicEventGiving({ ...row, giving_url: "http://giving.example.org" }),
    ).toBeNull();
  });
});

test("formats goals and end dates", () => {
  expect(formatEventGivingGoal(1500)).toBe("$1,500");
  expect(formatEventGivingGoal(1500.5)).toBe("$1,500.50");
  expect(formatEventGivingEndsOn("2026-12-20")).toBe("December 20, 2026");
});
