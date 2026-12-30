import { describe, expect, test } from "bun:test";
import {
  parseRideStops,
  ridersError,
  ridersFrom,
  rideStopText,
  validateRideStops,
} from "./ride-riders";

const STOPS = parseRideStops([
  {
    key: "usq",
    label: "Union Square",
    address: "857 Broadway",
    departs_at: "2027-01-10T11:00:00+00:00",
  },
  { key: "bk", label: "Brooklyn", address: null, departs_at: null },
  { key: "Bad Key", label: "Dropped" },
]);
const ana = {
  name: "Ana",
  email: "ana@example.test",
  phone: "(212) 555-0100",
  stop: "usq",
};

test("a stop is read in the event's zone, with its address", () => {
  expect(STOPS).toHaveLength(2);
  expect(rideStopText(STOPS[0], "America/New_York")).toMatch(
    /^Union Square · Jan 10, 2027.*6:00 AM EST\n857 Broadway$/,
  );
  expect(rideStopText(STOPS[1], "America/New_York")).toBe("Brooklyn");
});

test("riders without a stop go from the first rider's", () => {
  const riders = ridersFrom([ana, { ...ana, name: " Ben ", stop: "" }], 3);
  expect(riders.map(({ name, stop }) => [name, stop])).toEqual([
    ["Ana", "usq"],
    ["Ben", "usq"],
    ["", "usq"],
  ]);
});

test("says which detail is missing", () => {
  expect(ridersError([ana], STOPS)).toBeNull();
  expect(ridersError([{ ...ana, name: "" }], STOPS)).toContain("name");
  expect(ridersError([{ ...ana, email: "ana@x" }], STOPS)).toContain("email");
  expect(ridersError([{ ...ana, phone: "555" }], STOPS)).toContain("phone");
  expect(ridersError([{ ...ana, stop: "gone" }], STOPS)).toContain("stop");
  // Nothing to choose from, nothing to ask.
  expect(ridersError([{ ...ana, stop: "" }], [])).toBeNull();
});

describe("validateRideStops", () => {
  const keys = (stops: unknown[]) => {
    const result = validateRideStops(JSON.stringify(stops));
    return "data" in result ? result.data.map(({ key }) => key) : result;
  };

  test("a new stop gets a key of its own, and a renamed one keeps its key", () => {
    expect(
      keys([
        { key: "union-square", label: "17th St" },
        { label: "Union Square" },
        { label: "東京" },
      ]),
    ).toEqual(["union-square", "union-square-2", "stop"]);
  });

  test("refuses a nameless stop, a bad time, too many, and nonsense", () => {
    expect(keys([{ label: " " }])).toHaveProperty("error");
    expect(keys([{ label: "A", departsAt: "soon" }])).toHaveProperty("error");
    expect(keys(Array(11).fill({ label: "A" }))).toHaveProperty("error");
    expect(validateRideStops("{")).toHaveProperty("error");
    expect(validateRideStops("")).toEqual({ data: [] });
  });
});
