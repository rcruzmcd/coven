import { describe, expect, test } from "bun:test";
import { orderImportEvents } from "./import-events";

const NOW = new Date("2026-12-10T12:00:00Z");

describe("orderImportEvents (#1954)", () => {
  test("puts the events nearest today first, past or upcoming", () => {
    const ordered = orderImportEvents(
      [
        { id: "old", name: "Old gala", starts_at: "2024-05-01T00:00:00Z" },
        { id: "next", name: "Winter swap", starts_at: "2026-12-14T00:00:00Z" },
        { id: "last", name: "Fall drive", starts_at: "2026-12-01T00:00:00Z" },
        { id: "far", name: "Spring", starts_at: "2027-04-01T00:00:00Z" },
        { id: "bad", name: "Undated", starts_at: "" },
      ],
      NOW,
    );
    expect(ordered.map((event) => event.id)).toEqual([
      "next",
      "last",
      "far",
      "old",
      "bad",
    ]);
  });
});
