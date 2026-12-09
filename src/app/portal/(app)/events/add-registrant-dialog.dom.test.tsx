import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as RegistrantsActions from "./registrants-actions";
import * as PeopleActions from "../people/actions";
import type { RegistrationQuestion } from "@/lib/registration-questions";

type ActionResult = { error: string } | { success: true };

const addRegistrantActionMock = mock<
  (
    eventId: string,
    person: {
      id: string;
      name: string | null;
      email: string | null;
      phone: string | null;
    },
    partySize: number,
    optionCounts?: Record<string, number> | null,
    answers?: Record<string, unknown> | null,
    contact?: Record<string, unknown> | null,
  ) => Promise<ActionResult>
>(async () => ({ success: true }));

// #1407. No question by default; the case that is about one sets it.
const listOptionsMock = mock<
  () => Promise<{
    data: {
      prompt: string;
      options: {
        id: string;
        label: string;
        cap: number | null;
        taken: number;
      }[];
    } | null;
  }>
>(async () => ({ data: null }));

// #1501. No questions by default; the case that is about them sets them.
const listQuestionsMock = mock<() => Promise<{ data: RegistrationQuestion[] }>>(
  async () => ({ data: [] }),
);

mock.module("./registrants-actions", () => ({
  ...RegistrantsActions,
  addRegistrantAction: addRegistrantActionMock,
  listEventRegistrationOptionsAction: listOptionsMock,
  listEventRegistrationQuestionsAction: listQuestionsMock,
}));

const listPeopleActionMock = mock(async () => ({
  data: [
    {
      id: "person-1",
      name: "Sam Maybe",
      email: "sam@example.test",
      phone: null,
    },
  ],
}));

const createPersonActionMock = mock(async (formData: FormData) => ({
  success: true as const,
  person: {
    id: "new-1",
    name: String(formData.get("name")),
    email: String(formData.get("email")),
    phone: null,
  },
}));

mock.module("../people/actions", () => ({
  ...PeopleActions,
  listPeopleAction: listPeopleActionMock,
  createPersonAction: createPersonActionMock,
}));

const { AddRegistrantDialog } = await import("./add-registrant-dialog");

describe("AddRegistrantDialog", () => {
  beforeEach(() => {
    addRegistrantActionMock.mockClear();
    listOptionsMock.mockImplementation(async () => ({ data: null }));
    listQuestionsMock.mockImplementation(async () => ({ data: [] }));
  });

  test("records what the party needs when the event asks (#1407)", async () => {
    listOptionsMock.mockImplementation(async () => ({
      data: {
        prompt: "What do you need?",
        options: [
          { id: "own", label: "Own gear", cap: null, taken: 0 },
          { id: "ticket", label: "Need a ticket", cap: 1, taken: 1 },
        ],
      },
    }));
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.type(
      screen.getByPlaceholderText("Search by name or email..."),
      "Sam",
    );
    await user.click(await screen.findByText("Sam Maybe"));
    // Staff are not held to a cap, so a full option stays editable.
    await user.type(await screen.findByLabelText("Need a ticket (cap 1)"), "1");

    await user.click(screen.getByRole("button", { name: "Add registrant" }));

    expect(addRegistrantActionMock).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ id: "person-1" }),
      1,
      { ticket: 1 },
      null,
      null,
    );
  });

  test("registers the selected person without checking them in", async () => {
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.type(
      screen.getByPlaceholderText("Search by name or email..."),
      "Sam",
    );
    const match = await screen.findByText("Sam Maybe");
    await user.click(match);

    await user.click(screen.getByRole("button", { name: "Add registrant" }));

    expect(addRegistrantActionMock).toHaveBeenCalledWith(
      "event-1",
      {
        id: "person-1",
        name: "Sam Maybe",
        email: "sam@example.test",
        phone: null,
      },
      1,
      null,
      null,
      null,
    );
  });

  test("creates a new person as an attendee and saves their contact", async () => {
    // Issue #569: this defaulted to Sponsor. The short form shows no roles,
    // so Attendee has to be what is sent.
    createPersonActionMock.mockClear();
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.click(
      screen.getByRole("button", { name: "+ Create new person" }),
    );
    expect(screen.queryByRole("checkbox", { name: "Sponsor" })).toBeNull();

    await user.type(screen.getByLabelText(/^Name/), "Robin New");
    await user.type(screen.getByLabelText(/^Email/), "robin@example.test");
    await user.click(
      screen.getByRole("checkbox", { name: "I don't have Instagram" }),
    );
    await user.click(
      screen.getByRole("combobox", { name: /Preferred contact/ }),
    );
    await user.click(await screen.findByRole("option", { name: "Email" }));
    await user.click(screen.getByRole("button", { name: "Create & select" }));
    await screen.findByText("Robin New selected.");

    const sent = createPersonActionMock.mock.calls[0][0];
    expect(sent.get("isAttendee")).toBe("true");
    expect(sent.get("isSponsor")).toBe("false");
    expect(sent.get("personType")).toBe("individual");
    expect(sent.get("instagramHandle")).toBe("");

    await user.click(screen.getByRole("button", { name: "Add registrant" }));
    expect(addRegistrantActionMock).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ id: "new-1" }),
      1,
      null,
      null,
      expect.objectContaining({ hasNoInstagram: true, method: "email" }),
    );
  });

  test("rejects adding a registrant with no person selected", async () => {
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.click(screen.getByRole("button", { name: "Add registrant" }));

    expect(
      screen.getByText("Select or create a person to register."),
    ).toBeInTheDocument();
    expect(addRegistrantActionMock).not.toHaveBeenCalled();
  });

  test("records optional answers to the event's questions (#1501)", async () => {
    listQuestionsMock.mockImplementation(async () => ({
      data: [
        {
          id: "q-leaving",
          kind: "short_text",
          prompt: "Leaving from",
          help: null,
          // Shown, but not enforced for staff.
          required: true,
          options: [],
          min_value: null,
          max_value: null,
          show_if: null,
        },
        {
          id: "q-share",
          kind: "consent",
          prompt: "OK to share my contact details",
          help: null,
          required: false,
          options: [],
          min_value: null,
          max_value: null,
          show_if: null,
        },
      ],
    }));
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.type(
      screen.getByPlaceholderText("Search by name or email..."),
      "Sam",
    );
    await user.click(await screen.findByText("Sam Maybe"));
    await user.type(await screen.findByLabelText("Leaving from"), "Stowe");

    await user.click(screen.getByRole("button", { name: "Add registrant" }));

    // An unticked consent box is still an answer once anything was answered.
    expect(addRegistrantActionMock).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ id: "person-1" }),
      1,
      null,
      { "q-leaving": "Stowe", "q-share": false },
      null,
    );
  });

  test("sends no answers when staff left the questions alone (#1501)", async () => {
    listQuestionsMock.mockImplementation(async () => ({
      data: [
        {
          id: "q-share",
          kind: "consent",
          prompt: "OK to share my contact details",
          help: null,
          required: false,
          options: [],
          min_value: null,
          max_value: null,
          show_if: null,
        },
      ],
    }));
    const user = userEvent.setup();
    render(<AddRegistrantDialog eventId="event-1" />);

    await user.click(screen.getByRole("button", { name: "+ Add registrant" }));
    await user.type(
      screen.getByPlaceholderText("Search by name or email..."),
      "Sam",
    );
    await user.click(await screen.findByText("Sam Maybe"));
    await screen.findByText("OK to share my contact details");

    await user.click(screen.getByRole("button", { name: "Add registrant" }));

    expect(addRegistrantActionMock).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ id: "person-1" }),
      1,
      null,
      null,
      null,
    );
  });
});
