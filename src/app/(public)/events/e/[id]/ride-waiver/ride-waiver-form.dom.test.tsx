import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(() => {}) }),
}));
const accept = mock<(input: unknown) => Promise<{ success: true }>>(
  async () => ({ success: true }),
);
mock.module("./actions", () => ({ acceptRideWaiverAction: accept }));
const { RideWaiverForm } = await import("./ride-waiver-form");

function show(minorsAllowed: boolean) {
  render(
    <RideWaiverForm
      token="t"
      riderName="Ana"
      minorsAllowed={minorsAllowed}
      title="Participant Waiver"
      version={4}
    >
      <p>The words</p>
    </RideWaiverForm>,
  );
}
const press = () =>
  userEvent.click(screen.getByRole("button", { name: "Accept the waiver" }));

beforeEach(() => accept.mockClear());

describe("RideWaiverForm (#2015)", () => {
  test("starts unticked and sends nothing until it is", async () => {
    show(false);
    const box = screen.getByRole("checkbox", {
      name: /I have read and accept the Participant Waiver/,
    });
    expect(box).not.toBeChecked();
    expect(screen.queryByRole("radio")).toBeNull();
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("Tick the box");
    expect(accept).not.toHaveBeenCalled();
    await userEvent.click(box);
    await press();
    expect(accept).toHaveBeenCalledWith({
      token: "t",
      version: 4,
      accepted: true,
      guardianName: null,
    });
  });

  test("where minors may ride, asks who is accepting and for a guardian's name", async () => {
    show(true);
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("who is accepting");
    await userEvent.click(
      screen.getByRole("radio", { name: /guardian of Ana/ }),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: /for Ana/ }));
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("your own full name");
    await userEvent.type(screen.getByLabelText(/Your full name/), "Pat");
    await press();
    expect(accept).toHaveBeenCalledWith(
      expect.objectContaining({ guardianName: "Pat" }),
    );
  });
});
