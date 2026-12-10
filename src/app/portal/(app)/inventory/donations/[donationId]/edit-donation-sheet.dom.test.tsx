// Carried forward from donation-sheet.dom.test.tsx when #469 split the old
// view/edit DonationSheet into a dedicated detail page plus this edit-only
// sheet.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DonationRow } from "../donation-shared";
import type { DonationEditInput } from "../donation-edit-form";
import type { SaveDonationEditResult } from "../actions";
import { labelText } from "../../../../../../../test/labels";

const SAVED: SaveDonationEditResult = {
  success: true,
  codes: [],
  labelsHref: null,
  giveaway: null,
};

const saveDonationEditActionMock = mock<
  (id: string, input: DonationEditInput) => Promise<SaveDonationEditResult>
>(async () => SAVED);

mock.module("../actions", () => ({
  saveDonationEditAction: saveDonationEditActionMock,
}));

// What the new items' table (#1975) loads, as intake's tests stub it.
mock.module("../../../home/actions", () => ({
  getIntakeNumberedOnlyAction: async () => ({ data: false }),
  listEventGiveawayTiersAction: async () => ({ data: [] }),
}));
mock.module("../../../home/intake-scan-actions", () => ({
  classifyIntakeScanAction: async () => ({ error: "unset" }),
}));
mock.module("next/image", () => ({ default: () => null }));

// The sheet loads the item category vocabulary on open (issue #667). Without
// this the real Server Action runs and calls cookies() outside a request scope.
mock.module("../../categories/actions", () => ({
  listInventoryCategoriesAction: async () => ({
    data: [
      {
        id: "category-jacket",
        key: "jacket",
        label: "Jacket",
        groupKey: "outerwear",
        groupLabel: "Outerwear",
        isActive: true,
      },
      {
        id: "category-beanie",
        key: "beanie",
        label: "Beanie",
        groupKey: "accessories",
        groupLabel: "Accessories",
        isActive: true,
      },
    ],
  }),
}));

const { EditDonationSheet } = await import("./edit-donation-sheet");

// face_value is intentionally null here: happy-dom's numeric step-mismatch
// algorithm for <input type="number" step="0.01"> misreports valid values
// (e.g. "40") as invalid, which silently blocks the Save button's
// form="..." submission in these tests. Not exercised by these cases anyway.
function makeDonation(overrides: Partial<DonationRow> = {}): DonationRow {
  return {
    id: "donation-1",
    donated_at: "2026-05-01",
    notes: "Dropped off at HQ",
    event_id: null,
    donor_id: "donor-1",
    donor: {
      id: "donor-1",
      name: "Jane Donor",
      is_anonymous: false,
      source_type: "individual",
    },
    event: null,
    inventory_items: [
      {
        id: "item-1",
        description: "Winter jacket",
        type: null,
        category_id: "category-jacket",
        category_key: "jacket",
        category_label: "Jacket",
        size: "M",
        gender: "unisex",
        condition: "good",
        face_value: null,
        status: "available",
        intended_use: "gear_library",
        photo_url: null,
        notes: null,
      },
    ],
    ...overrides,
  };
}

async function openSheet(
  user: ReturnType<typeof userEvent.setup>,
  donation: DonationRow = makeDonation(),
) {
  render(<EditDonationSheet donation={donation} events={[]} />);
  await user.click(screen.getByRole("button", { name: "Edit" }));
}

/** The one save's input. */
function savedInput(): DonationEditInput {
  expect(saveDonationEditActionMock).toHaveBeenCalledTimes(1);
  return saveDonationEditActionMock.mock.calls[0][1];
}

const secondItem = {
  ...makeDonation().inventory_items[0],
  id: "item-2",
  description: "Beanie",
};

describe("EditDonationSheet", () => {
  beforeEach(() => {
    saveDonationEditActionMock.mockClear();
    saveDonationEditActionMock.mockImplementation(async () => SAVED);
  });

  test("opens straight into the edit form with the donation's values", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    expect(screen.getByText("Jane Donor")).toBeInTheDocument();
    expect(screen.getByLabelText("Donation notes")).toHaveValue(
      "Dropped off at HQ",
    );
    expect(screen.getByLabelText(labelText("Item description"))).toHaveValue(
      "Winter jacket",
    );
  });

  test("keeps the linked event, even one outside the picker's list", async () => {
    const user = userEvent.setup();
    await openSheet(
      user,
      makeDonation({
        event_id: "event-old",
        event: { id: "event-old", name: "Last Winter's Drive" },
      }),
    );

    expect(screen.getByLabelText("Source event")).toHaveTextContent(
      "Last Winter's Drive",
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(savedInput().eventId).toBe("event-old");
  });

  test("sends no event for a donation not taken at one", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    expect(screen.getByLabelText("Source event")).toHaveTextContent("No event");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(savedInput().eventId).toBe("");
  });

  test("saves an edited donation date and notes", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    const notesField = screen.getByLabelText("Donation notes");
    await user.clear(notesField);
    await user.type(notesField, "Updated notes");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    const input = savedInput();
    expect(input.notes).toBe("Updated notes");
    expect(input.updates).toEqual([]);
    // Closed after a successful save, with the refresh that follows it (#1951).
    await waitFor(
      () =>
        expect(
          screen.queryByLabelText("Donation notes"),
        ).not.toBeInTheDocument(),
      { timeout: 4_000 },
    );
  });

  test("saves an edited item in the same save as the donation", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    const descriptionField = screen.getByLabelText(
      labelText("Item description"),
    );
    await user.clear(descriptionField);
    await user.type(descriptionField, "Winter parka");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(savedInput().updates).toEqual([
      expect.objectContaining({
        id: "item-1",
        description: "Winter parka",
        // Required by the parser, so an untouched one is carried through.
        intendedUse: "gear_library",
        categoryIsOther: false,
      }),
    ]);
  });

  test("shows each item's intended use as an editable field", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    expect(screen.getByLabelText("Intended use")).toHaveTextContent(
      "Gear library",
    );
  });

  test("sends no item edits when no item fields changed", async () => {
    const user = userEvent.setup();
    await openSheet(user);
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(savedInput()).toMatchObject({
      updates: [],
      additions: [],
      removals: [],
    });
  });

  test("removes an item after a confirmation that names it and asks why", async () => {
    const user = userEvent.setup();
    await openSheet(
      user,
      makeDonation({
        inventory_items: [makeDonation().inventory_items[0], secondItem],
      }),
    );

    await user.click(screen.getAllByRole("button", { name: "Remove" })[1]);
    expect(await screen.findByText("Remove “Beanie”?")).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Remove item" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(labelText("Reason")), "Duplicate");
    await user.click(confirm);

    expect(
      await screen.findByText("Item 2 will be removed: Beanie"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(savedInput().removals).toEqual([
      { id: "item-2", reason: "Duplicate" },
    ]);
  });

  test("a marked item can be kept again", async () => {
    const user = userEvent.setup();
    await openSheet(
      user,
      makeDonation({
        inventory_items: [makeDonation().inventory_items[0], secondItem],
      }),
    );
    await user.click(screen.getAllByRole("button", { name: "Remove" })[1]);
    await user.type(
      await screen.findByLabelText(labelText("Reason")),
      "Mistake",
    );
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    await user.click(await screen.findByRole("button", { name: "Keep item" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(savedInput().removals).toEqual([]);
  });

  test("won't remove the last item, or one that isn't available", async () => {
    const user = userEvent.setup();
    await openSheet(user);
    expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
    expect(
      screen.getByText(/A donation needs at least one item/),
    ).toBeInTheDocument();
  });

  test("a distributed item can't be removed", async () => {
    const user = userEvent.setup();
    await openSheet(
      user,
      makeDonation({
        inventory_items: [
          makeDonation().inventory_items[0],
          { ...secondItem, status: "distributed" },
        ],
      }),
    );
    expect(screen.getAllByRole("button", { name: "Remove" })[1]).toBeDisabled();
    expect(
      screen.getByText(/Only an available item can be removed/),
    ).toBeInTheDocument();
  });

  test("adds items in intake's table and names their problems before saving", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    await user.click(screen.getByRole("button", { name: "Add items" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(saveDonationEditActionMock).not.toHaveBeenCalled();

    const descriptions = screen.getAllByLabelText(
      labelText("Item description"),
    );
    await user.type(descriptions[descriptions.length - 1], "Ski gloves");
    await user.click(screen.getByRole("button", { name: "Don't add items" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(savedInput().additions).toEqual([]);
  });

  test("stays open on the new items' codes after a save that added some", async () => {
    saveDonationEditActionMock.mockImplementation(async () => ({
      ...SAVED,
      codes: [{ itemId: "item-9", code: "AB12CD", description: "Ski gloves" }],
      labelsHref: "/portal/inventory/items/labels?items=item-9",
    }));
    const user = userEvent.setup();
    await openSheet(user);
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("AB12CD", {}, { timeout: 4_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print label" })).toHaveAttribute(
      "href",
      "/portal/inventory/items/labels?items=item-9",
    );
  }, 15000);

  test("shows a discard confirmation when closing with unsaved changes", async () => {
    const user = userEvent.setup();
    await openSheet(user);

    const notesField = screen.getByLabelText("Donation notes");
    await user.type(notesField, " more");
    await user.click(screen.getByRole("button", { name: "Close" }));

    // The confirmation opens through Base UI's dialog transition and the sheet
    // closes through another, so every step here waits for the tree to settle
    // instead of reading it synchronously off the click. On a loaded full-suite
    // run the synchronous reads ran before the dialog had mounted (#827).
    expect(await screen.findByText("Discard changes?")).toBeInTheDocument();

    await user.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Discard changes?")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Donation notes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );

    await waitFor(
      () =>
        expect(
          screen.queryByLabelText("Donation notes"),
        ).not.toBeInTheDocument(),
      { timeout: 4_000 },
    );
  });

  test("shows the server error and stays open on failure", async () => {
    saveDonationEditActionMock.mockImplementation(async () => ({
      error: "Could not save the donation. Please try again.",
    }));
    const user = userEvent.setup();
    await openSheet(user);

    const notesField = screen.getByLabelText("Donation notes");
    await user.type(notesField, " more");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Could not save the donation. Please try again."),
    ).toBeInTheDocument();
    // The role query must outwait Base UI's inert/aria-hidden transition on
    // the sheet portal: byText finds the error regardless of aria-hidden, but
    // byRole excludes inaccessible elements, and on contended CI runners the
    // transition can outlast findByRole's default 1s timeout (#540). The test
    // gets a budget of its own, because a waiter allowed to run as long as
    // bun's default 5s per-test timeout can never actually reach it -- the
    // test times out first, which is what CI kept seeing.
    await waitFor(
      () =>
        expect(
          screen.getByRole("button", { name: "Save changes" }),
        ).toBeEnabled(),
      { timeout: 5000 },
    );
  }, 15000);
});
