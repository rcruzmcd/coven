import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { EventGiveCard } from "./event-give-card";

// What public_events returns: the giving fields are null for a share-only
// event, and the card re-checks the end date itself.
const PUBLIC = {
  giving_url: "https://giving.example.org/winter-swap",
  giving_provider_label: "Example Giving",
  giving_goal: 1500,
  giving_ends_on: "2026-12-20",
  timezone: "America/New_York",
};
const SHARE_ONLY = {
  giving_url: null,
  giving_provider_label: null,
  giving_goal: null,
  giving_ends_on: null,
  timezone: "America/New_York",
};

describe("EventGiveCard", () => {
  test("renders nothing for a share-only event", () => {
    const { container } = render(
      <EventGiveCard event={SHARE_ONLY} now={new Date("2026-12-10T12:00Z")} />,
    );
    expect(container.innerHTML).toBe("");
  });

  test("a public event shows the link, goal, end date and provider", () => {
    render(
      <EventGiveCard event={PUBLIC} now={new Date("2026-12-10T12:00Z")} />,
    );
    const link = screen.getByRole("link", { name: "Give to this event" });
    expect(link.getAttribute("href")).toBe(PUBLIC.giving_url);
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(
      screen.getByText("Raising $1,500 · Open through December 20, 2026"),
    ).toBeTruthy();
    expect(screen.getByText("Opens on Example Giving.")).toBeTruthy();
  });

  test("stays through the last day in the event's zone, then disappears", () => {
    // 11pm on the 20th in New York is already the 21st in UTC.
    const lastEvening = render(
      <EventGiveCard event={PUBLIC} now={new Date("2026-12-21T04:00Z")} />,
    );
    expect(lastEvening.container.innerHTML).not.toBe("");
    lastEvening.unmount();

    const { container } = render(
      <EventGiveCard event={PUBLIC} now={new Date("2026-12-21T06:00Z")} />,
    );
    expect(container.innerHTML).toBe("");
  });

  test("never renders a URL that is not https", () => {
    const { container } = render(
      <EventGiveCard
        event={{ ...PUBLIC, giving_url: "javascript:alert(1)" }}
        now={new Date("2026-12-10T12:00Z")}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
