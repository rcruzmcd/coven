import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventRow } from "./event-badges";
import * as EventsActions from "./actions";

type ActionResult = { error: string } | { success: true };
const actionMock = () =>
  mock<(id: string, formData: FormData) => Promise<ActionResult>>(async () => ({
    success: true,
  }));

const groupChatMock = actionMock();
const carpoolMock = actionMock();
const autoAssignMock = actionMock();

mock.module("./actions", () => ({
  ...EventsActions,
  updateEventGroupChatAction: groupChatMock,
  updateEventCarpoolSettingsAction: carpoolMock,
  updateEventAutoAssignAction: autoAssignMock,
}));

const partnerRideMock = actionMock();
mock.module("./partner-ride-actions", () => ({
  updateEventPartnerRideAction: partnerRideMock,
  updateRidePaymentMethodsAction: actionMock(),
}));

const { PartnerRideSettingsDialog } =
  await import("./partner-ride-settings-dialog");
const { GroupChatSettingsDialog } =
  await import("./group-chat-settings-dialog");
const { CarpoolSettingsDialog } = await import("./carpool-settings-dialog");
const { AutoAssignSettingsDialog } =
  await import("./auto-assign-settings-dialog");

function makeEvent(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: "event-1",
    name: "Winter Gear Swap",
    location: "HQ",
    starts_at: "2026-09-01T14:00:00.000Z",
    ends_at: "2026-09-01T18:00:00.000Z",
    timezone: "America/New_York",
    visibility: "public",
    status: "published",
    attendance_count: null,
    attendance_notes: null,
    description: null,
    capacity: null,
    registration_enabled: true,
    registration_deadline: null,
    auto_assign_discount_codes: false,
    budget_amount: null,
    event_lead_id: null,
    event_lead: null,
    report_status: "not_started",
    report_summary: null,
    feedback_notes: null,
    content_notes: null,
    report_submitted_at: null,
    report_submitted_by: null,
    program_ids: [],
    flier_url: null,
    ...overrides,
  };
}

const submittedKeys = (fn: ReturnType<typeof actionMock>) =>
  [...fn.mock.calls[0][1].keys()].sort();

beforeEach(() => {
  groupChatMock.mockClear();
  carpoolMock.mockClear();
  autoAssignMock.mockClear();
  partnerRideMock.mockClear();
});

describe("GroupChatSettingsDialog (#1781)", () => {
  test("saves the switch and name, and nothing else", async () => {
    const user = userEvent.setup();
    render(<GroupChatSettingsDialog event={makeEvent()} />);

    await user.click(
      screen.getByRole("button", { name: "Group chat settings" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("switch", {
        name: "This event has a group chat",
      }),
    );
    await user.type(
      within(dialog).getByLabelText("Group chat name"),
      "Instagram chat",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(groupChatMock).toHaveBeenCalledTimes(1));
    expect(submittedKeys(groupChatMock)).toEqual([
      "groupChatEnabled",
      "groupChatLabel",
    ]);
    const formData = groupChatMock.mock.calls[0][1];
    expect(formData.get("groupChatEnabled")).toBe("on");
    expect(formData.get("groupChatLabel")).toBe("Instagram chat");
  });
});

describe("PartnerRideSettingsDialog (#2003)", () => {
  const method = (key: string, label: string) => ({
    key,
    label,
    handle: "",
    instructions: "",
  });

  test("a new ride starts from the event's date with every method ticked", async () => {
    const user = userEvent.setup();
    render(
      <PartnerRideSettingsDialog
        event={makeEvent({
          partner_ride: null,
          ride_payment_methods: [
            method("venmo", "Venmo"),
            method("zelle", "Zelle"),
          ],
        })}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Partner ride settings" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(/^Company\b(?!'s)/),
      "Bus Co",
    );
    await user.type(within(dialog).getByLabelText(/^Price per seat/), "45");
    await user.type(within(dialog).getByLabelText(/^Seats available/), "50");
    await user.click(within(dialog).getByRole("checkbox", { name: "Zelle" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(partnerRideMock).toHaveBeenCalledTimes(1));
    const formData = partnerRideMock.mock.calls[0][1];
    expect(formData.getAll("paymentMethods")).toEqual(["venmo"]);
    expect(formData.get("paymentDeadline")).toBe("2026-09-01T14:00:00.000Z");
    expect(formData.get("companyName")).toBe("Bus Co");
  });

  test("says where to add payment methods when there are none", async () => {
    const user = userEvent.setup();
    render(<PartnerRideSettingsDialog event={makeEvent()} />);
    await user.click(
      screen.getByRole("button", { name: "Partner ride settings" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).getByText(/None set up yet/)).toBeInTheDocument();
  });
});

describe("CarpoolSettingsDialog (#1780)", () => {
  const question = (
    id: string,
    kind: string,
    archived_at: string | null = null,
  ) => ({ id, kind, prompt: `Question ${id}`, archived_at });

  test("offers only saved, unarchived number questions for seats", async () => {
    const user = userEvent.setup();
    render(
      <CarpoolSettingsDialog
        event={makeEvent({
          carpools_enabled: true,
          registration_questions: [
            question("a", "number"),
            question("b", "text"),
            question("c", "number", "2026-01-01T00:00:00Z"),
          ] as unknown as EventRow["registration_questions"],
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Carpool settings" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("Seats come from"));
    const options = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Typed for each car", "Question a"]);
  });

  test("saves the seats question and notice, and nothing else", async () => {
    const user = userEvent.setup();
    render(<CarpoolSettingsDialog event={makeEvent()} />);

    await user.click(screen.getByRole("button", { name: "Carpool settings" }));
    const dialog = await screen.findByRole("dialog");
    // No number question, so no seats choice to offer.
    expect(within(dialog).queryByLabelText("Seats come from")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(carpoolMock).toHaveBeenCalledTimes(1));
    expect(submittedKeys(carpoolMock)).toEqual([
      "carpoolNoticeMode",
      "carpoolNoticeText",
      "carpoolOpen",
      "carpoolOwnWayOptionId",
      "carpoolQuestionId",
      "carpoolSeatsQuestionId",
    ]);
    // Open until staff close it (#2016).
    expect(carpoolMock.mock.calls[0][1].get("carpoolOpen")).toBe("on");
    expect(carpoolMock.mock.calls[0][1].get("carpoolNoticeMode")).toBe(
      "organization",
    );
  });
});

describe("CarpoolSettingsDialog, open or closed (#2016)", () => {
  test("closes carpool and names its question and own-way answer", async () => {
    carpoolMock.mockClear();
    const user = userEvent.setup();
    render(
      <CarpoolSettingsDialog
        event={makeEvent({
          carpools_enabled: true,
          carpool_open: true,
          registration_questions: [
            {
              id: "q-carpool",
              kind: "single_choice",
              prompt: "Carpool?",
              options: [
                { id: "none", label: "No thanks" },
                { id: "drive", label: "I can drive" },
              ],
            },
            // Asked only of some, so it can't be the one.
            {
              id: "q-follow",
              kind: "single_choice",
              prompt: "Which car?",
              options: [],
              show_if: { any: [] },
            },
          ] as unknown as EventRow["registration_questions"],
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Carpool settings" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("switch", { name: "Carpool is open" }),
    );
    await user.click(within(dialog).getByLabelText("Carpool question"));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["None", "Carpool?"]);
    await user.click(screen.getByRole("option", { name: "Carpool?" }));
    await user.click(within(dialog).getByLabelText(/get there themselves/));
    await user.click(screen.getByRole("option", { name: "No thanks" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(carpoolMock).toHaveBeenCalledTimes(1));
    const sent = carpoolMock.mock.calls[0][1];
    expect(sent.get("carpoolOpen")).toBe("off");
    expect(sent.get("carpoolQuestionId")).toBe("q-carpool");
    expect(sent.get("carpoolOwnWayOptionId")).toBe("none");
  });
});

describe("AutoAssignSettingsDialog (#1781)", () => {
  test("saves only the auto-assign switch", async () => {
    const user = userEvent.setup();
    render(<AutoAssignSettingsDialog event={makeEvent()} />);

    await user.click(
      screen.getByRole("button", { name: "Discount code settings" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("switch", {
        name: "Auto-assign discount codes to new registrants",
      }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(autoAssignMock).toHaveBeenCalledTimes(1));
    expect(submittedKeys(autoAssignMock)).toEqual(["autoAssignDiscountCodes"]);
    expect(autoAssignMock.mock.calls[0][1].get("autoAssignDiscountCodes")).toBe(
      "on",
    );
  });
});
