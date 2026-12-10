import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CreateDonationInput } from "./donation-form";
import * as HomeActions from "./actions";
import { labelText } from "../../../../../test/labels";
import { PortalDeviceProvider } from "@/lib/portal/device-context";

// A save refreshes the route before the confirmation commits (#1951), one
// more render than a slow CI runner fits in the default 1s.
const SETTLE = { timeout: 4_000 };

type CreateDonationResult = HomeActions.CreateDonationResult & {
  labelsHref?: string | null;
};

const SAVED: CreateDonationResult = {
  success: true,
  donationId: "donation-1",
  codes: [{ itemId: "item-1", code: "K7M2QX" }],
  giveaway: null,
  labelsHref: "/portal/inventory/donations/labels?donation=donation-1",
};

const createDonationActionMock = mock<
  (input: CreateDonationInput) => Promise<CreateDonationResult>
>(async () => SAVED);

const classifyIntakeScanActionMock = mock<
  (
    scanned: string,
  ) => Promise<
    { data: import("./intake-scan-actions").IntakeScan } | { error: string }
  >
>(async () => ({ error: "unset" }));

mock.module("./intake-scan-actions", () => ({
  classifyIntakeScanAction: classifyIntakeScanActionMock,
}));

// Events without a tiered giveaway return no tiers, which is the default the
// existing cases exercise -- the per-item tier picker stays hidden.
const listEventGiveawayTiersActionMock = mock<
  (eventId: string) => Promise<{ data: HomeActions.GiveawayTierOption[] }>
>(async () => ({ data: [] }));

// Random codes at intake unless a case says otherwise (#1541).
const getIntakeNumberedOnlyActionMock = mock<() => Promise<{ data: boolean }>>(
  async () => ({ data: false }),
);

mock.module("./actions", () => ({
  ...HomeActions,
  createDonationAction: createDonationActionMock,
  getIntakeNumberedOnlyAction: getIntakeNumberedOnlyActionMock,
  listEventGiveawayTiersAction: listEventGiveawayTiersActionMock,
}));

// The photo field (#781) reaches Supabase Storage and a Server Action, neither
// of which exists under happy-dom. next/image builds a real URL from the src at
// render, which happy-dom refuses.
mock.module("next/image", () => ({ default: () => null }));

const GEAR_PHOTO_URL =
  "http://127.0.0.1:54321/storage/v1/object/public/gear-photos/tenant-1/photo-2.jpg";

mock.module("@/lib/storage/gear-photos", () => ({
  GEAR_PHOTOS_BUCKET: "gear-photos",
  gearPhotoPathFromUrl: () => null,
  uploadGearPhoto: async (_file: File, path: string) => ({
    url: GEAR_PHOTO_URL,
    path,
  }),
  deleteGearPhoto: async () => {},
}));

mock.module("@/app/portal/(app)/gear-photo-actions", () => ({
  createGearPhotoPathAction: async () => ({ path: "tenant-1/photo-2.jpg" }),
}));

// The sheet loads event options on open whenever a caller passes neither an
// events list nor a fixed eventId.
mock.module("../events/actions", () => ({
  listEventOptionsAction: async () => ({ data: [] }),
}));

// The item category vocabulary (issue #667), also loaded on open.
mock.module("../inventory/categories/actions", () => ({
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
        id: "category-other",
        key: "other",
        label: "Other",
        groupKey: "other",
        groupLabel: "Other",
        isActive: true,
      },
    ],
  }),
}));

// The donor is picked from People (#1592). createPersonAction backs the
// picker's "+ Create new person".
const JANE = {
  id: "person-jane",
  name: "Jane Donor",
  preferred_name: null,
  email: "jane@example.com",
  phone: null,
  person_type: "individual",
  auth_user_id: null,
  has_portal_access: false,
};

mock.module("../people/actions", () => ({
  listPeopleAction: async () => ({ data: [JANE] }),
  createPersonAction: async () => ({ success: true, person: JANE }),
}));

const { AddDonationModal } = await import("./add-donation-modal");

async function openModal(user: ReturnType<typeof userEvent.setup>) {
  render(<AddDonationModal />);
  await user.click(screen.getByRole("button", { name: "Record donation" }));
}

async function pickOption(
  user: ReturnType<typeof userEvent.setup>,
  field: string,
  label: string,
  index = 0,
) {
  await user.click(screen.getAllByLabelText(labelText(field))[index]);
  const listbox = await screen.findByRole("listbox");
  await user.click(within(listbox).getByRole("option", { name: label }));
}

async function selectItemCategory(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  index = 0,
) {
  await pickOption(user, "Item category", label, index);
}

// Required since #1975 (the parser always required it; the label now says so
// and the form checks it before saving).
async function selectCondition(
  user: ReturnType<typeof userEvent.setup>,
  label = "Good",
  index = 0,
) {
  await pickOption(user, "Condition", label, index);
}

async function pickDonor(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.type(
    screen.getByRole("combobox", { name: labelText("Donor") }),
    name.split(" ")[0],
  );
  // An option reads as the name followed by the email.
  await user.click(
    await screen.findByRole("option", { name: new RegExp(`^${name}`) }),
  );
}

async function fillDonorAndContinue(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await pickDonor(user, name);
  await user.click(screen.getByRole("button", { name: "Continue" }));
}

describe("AddDonationModal", () => {
  beforeEach(() => {
    createDonationActionMock.mockClear();
    createDonationActionMock.mockImplementation(async () => SAVED);
    classifyIntakeScanActionMock.mockClear();
    listEventGiveawayTiersActionMock.mockClear();
    listEventGiveawayTiersActionMock.mockImplementation(async () => ({
      data: [],
    }));
    getIntakeNumberedOnlyActionMock.mockImplementation(async () => ({
      data: false,
    }));
  });

  // A form slides up from the bottom on a phone, like every other portal
  // form; at a desk it stays a right-hand sheet.
  test("opens from the bottom on a phone and the right at a desk", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <PortalDeviceProvider device="mobile">
        <AddDonationModal />
      </PortalDeviceProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Record donation" }));
    expect(
      document.querySelector('[data-slot="sheet-content"]'),
    ).toHaveAttribute("data-side", "bottom");
    unmount();

    await openModal(user);
    expect(
      document.querySelector('[data-slot="sheet-content"]'),
    ).toHaveAttribute("data-side", "right");
  });

  test("blocks continuing without a donor", async () => {
    const user = userEvent.setup();
    await openModal(user);

    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      screen.getByText("Pick a donor, or mark the donation anonymous."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Step 2 of 2/)).not.toBeInTheDocument();
  });

  test("an anonymous donation drops the picked donor and sends none (#1592)", async () => {
    const user = userEvent.setup();
    await openModal(user);

    await pickDonor(user, "Jane Donor");
    await user.click(screen.getByRole("checkbox", { name: "Anonymous donor" }));
    expect(
      screen.queryByRole("combobox", { name: labelText("Donor") }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Jane Donor")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    await screen.findByText("Donation recorded", {}, SETTLE);
    const payload = createDonationActionMock.mock.calls[0][0];
    expect(payload.isAnonymous).toBe(true);
    expect(payload.donorId).toBeUndefined();
  });

  test("unticking anonymous brings the picker back empty", async () => {
    const user = userEvent.setup();
    await openModal(user);

    const anonymous = screen.getByRole("checkbox", { name: "Anonymous donor" });
    await user.click(anonymous);
    await user.click(anonymous);

    expect(
      screen.getByRole("combobox", { name: labelText("Donor") }),
    ).toHaveValue("");
  });

  test("advances to the items step once donor details are valid", async () => {
    const user = userEvent.setup();
    await openModal(user);

    await fillDonorAndContinue(user, "Jane Donor");

    expect(screen.getByText("Step 2 of 2 · Donated items")).toBeInTheDocument();
    expect(screen.getByText("Item 1")).toBeInTheDocument();
  });

  test("adding and removing items keeps at least one item", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    expect(
      screen.getByRole("button", { name: "Remove item 1" }),
    ).toBeDisabled();

    await user.click(
      screen.getByRole("button", { name: "+ Add another item" }),
    );
    expect(screen.getByText("Item 2")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove item 1" }),
    ).not.toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove item 1" }));
    expect(screen.queryByText("Item 2")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove item 1" }),
    ).toBeDisabled();
  });

  test("submits the donation and maps blank optional item fields to undefined", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    await screen.findByText("Donation recorded", {}, SETTLE);
    expect(createDonationActionMock).toHaveBeenCalledTimes(1);

    const payload = createDonationActionMock.mock.calls[0][0];
    expect(payload.isAnonymous).toBe(false);
    expect(payload.donorId).toBe("person-jane");
    expect(payload.items).toEqual([
      {
        description: "Winter jacket",
        size: undefined,
        categoryKey: "jacket",
        categoryDetail: undefined,
        gender: undefined,
        condition: "good",
        faceValue: null,
        notes: undefined,
        intendedUse: "gear_library",
      },
    ]);
  });

  // Keyed on the item, not on its index: every id in an item card is suffixed
  // with `item.key`, and a photo landing on the wrong draft is exactly what an
  // index-keyed update would produce.
  test("attaches a photo to the item it was added to", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(
      screen.getByRole("button", { name: "+ Add another item" }),
    );

    const descriptions = screen.getAllByLabelText(
      labelText("Item description"),
    );
    await user.type(descriptions[1], "Helmet");
    await selectItemCategory(user, "Jacket", 1);
    await selectCondition(user, "Good", 1);
    await user.click(
      screen.getByRole("button", { name: "More details for item 2" }),
    );
    await user.upload(
      screen.getAllByLabelText("Photo")[1],
      new File([new Uint8Array([137, 80, 78, 71])], "gear.png", {
        type: "image/png",
      }),
    );
    await screen.findByRole("button", { name: "Remove photo" });

    await user.click(screen.getByRole("button", { name: "Save donation" }));
    await screen.findByText("Donation recorded", {}, SETTLE);

    const payload = createDonationActionMock.mock.calls[0][0];
    expect(payload.items[0].photoUrl).toBeUndefined();
    expect(payload.items[1].photoUrl).toBe(GEAR_PHOTO_URL);
  });

  test("shows the server error and stays open on failure", async () => {
    createDonationActionMock.mockImplementation(async () => ({
      error: {
        code: "server_error" as const,
        message: "Could not save the donation. Please try again.",
      },
    }));
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    expect(
      await screen.findByText("Could not save the donation. Please try again."),
    ).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 2 · Donated items")).toBeInTheDocument();
  });

  test("hides the source event picker when no events are provided", async () => {
    const user = userEvent.setup();
    await openModal(user);

    expect(screen.queryByLabelText(labelText("Source event"))).toBeNull();
  });

  test("hides the source event picker when a fixed eventId is given", async () => {
    const user = userEvent.setup();
    render(
      <AddDonationModal
        eventId="event-1"
        events={[{ id: "event-1", name: "Winter Gear Drive" }]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Record donation" }));

    expect(screen.queryByLabelText(labelText("Source event"))).toBeNull();
  });

  test("submits the selected source event when no fixed eventId is given", async () => {
    const user = userEvent.setup();
    render(
      <AddDonationModal
        events={[
          { id: "event-1", name: "Winter Gear Drive" },
          { id: "event-2", name: "Spring Cleanup" },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Record donation" }));
    await fillDonorAndContinue(user, "Jane Donor");

    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByLabelText(labelText("Source event")));
    const listbox = await screen.findByRole("listbox");
    await user.click(within(listbox).getByText("Spring Cleanup"));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    await screen.findByText("Donation recorded", {}, SETTLE);
    const payload = createDonationActionMock.mock.calls[0][0];
    expect(payload.eventId).toBe("event-2");
  });

  test("the confirmation lists each item's code and offers its labels (#1420)", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");
    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    await screen.findByText("Donation recorded", {}, SETTLE);
    expect(screen.getByText("K7M2QX")).toBeInTheDocument();
    expect(
      screen.getByText("Winter jacket", { selector: "span" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Print label/).closest("a")).toHaveAttribute(
      "href",
      "/portal/inventory/donations/labels?donation=donation-1",
    );
  });

  test("a scanned barcode is recorded and prefills an empty item (#1420)", async () => {
    classifyIntakeScanActionMock.mockImplementation(async () => ({
      data: {
        kind: "barcode" as const,
        value: "012345678905",
        prefill: { description: "Burton gloves", categoryKey: "jacket" },
      },
    }));
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.click(
      screen.getByRole("button", {
        name: "Scan a label or barcode for item 1",
      }),
    );
    await user.type(
      screen.getByRole("textbox", { name: /scan/i }),
      "012345678905{Enter}",
    );

    expect(await screen.findByText(/Barcode 012345678905/)).toBeInTheDocument();
    expect(screen.getByLabelText(labelText("Item description"))).toHaveValue(
      "Burton gloves",
    );

    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));
    await screen.findByText("Donation recorded", {}, SETTLE);
    const payload = createDonationActionMock.mock.calls[0][0];
    expect(payload.items[0]).toMatchObject({
      barcode: "012345678905",
      categoryKey: "jacket",
    });
    expect(payload.items[0].assetTag).toBeUndefined();
  });

  test("a scanned blank label goes on the item, and opening with one prefills it (#1420)", async () => {
    const user = userEvent.setup();
    render(<AddDonationModal initialAssetTag="B7K2QX" />);

    await fillDonorAndContinue(user, "Jane Donor");
    expect(screen.getByText(/Pre-printed label B7K2QX/)).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));
    await screen.findByText("Donation recorded", {}, SETTLE);
    expect(createDonationActionMock.mock.calls[0][0].items[0].assetTag).toBe(
      "B7K2QX",
    );
  });

  test("on numbered codes only, an item with nothing scanned is saved without a code (#1541)", async () => {
    getIntakeNumberedOnlyActionMock.mockImplementation(async () => ({
      data: true,
    }));
    createDonationActionMock.mockImplementation(async () => ({
      ...SAVED,
      codes: [],
      labelsHref: null,
    }));
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    expect(await screen.findByText(/save it without one/)).toBeInTheDocument();
    expect(screen.queryByText(/A new code is created/)).not.toBeInTheDocument();

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    await screen.findByText("Donation recorded", {}, SETTLE);
    expect(screen.getByText("The donation is saved.")).toBeInTheDocument();
    expect(screen.queryByText(/Print label/)).not.toBeInTheDocument();
  });

  // #1975: one save shows every problem, not one per save.
  test("saving with several invalid items marks every problem and focuses the first", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await user.click(
      screen.getByRole("button", { name: "+ Add another item" }),
    );
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    expect(createDonationActionMock).not.toHaveBeenCalled();
    // Item 1: category, condition. Item 2: description, category, condition.
    expect(
      screen.getByText("5 problems need fixing across 2 items"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Item 2: Description is required." }),
    ).toBeInTheDocument();

    const categories = screen.getAllByLabelText(labelText("Item category"));
    expect(categories[0]).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(categories[0]);
    expect(
      screen.getAllByLabelText(labelText("Item description"))[1],
    ).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getAllByLabelText(labelText("Item description"))[0],
    ).not.toHaveAttribute("aria-invalid");

    // Fixing a field clears its own message and nothing else.
    await selectItemCategory(user, "Jacket");
    expect(categories[0]).not.toHaveAttribute("aria-invalid");
    expect(
      screen.getByText("4 problems need fixing across 2 items"),
    ).toBeInTheDocument();

    // A link in the summary moves focus to the field it names.
    await user.click(
      screen.getByRole("button", { name: "Item 2: Description is required." }),
    );
    expect(document.activeElement).toBe(
      screen.getAllByLabelText(labelText("Item description"))[1],
    );
  });

  test("the server's item errors land on the rows they name", async () => {
    createDonationActionMock.mockImplementation(async () => ({
      error: {
        code: "invalid_input" as const,
        message: "Item 1: a barcode is 8 to 14 digits.",
        fields: { "items.0.barcode": "Item 1: a barcode is 8 to 14 digits." },
      },
    }));
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");
    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Winter jacket",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);
    await user.click(screen.getByRole("button", { name: "Save donation" }));

    expect(
      await screen.findByRole("button", {
        name: "Item 1: A barcode is 8 to 14 digits.",
      }),
    ).toBeInTheDocument();
  });

  test("duplicating an item copies it without its label", async () => {
    const user = userEvent.setup();
    render(<AddDonationModal initialAssetTag="B7K2QX" />);
    await fillDonorAndContinue(user, "Jane Donor");
    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Burton gloves",
    );
    await selectItemCategory(user, "Jacket");
    await selectCondition(user);

    await user.click(screen.getByRole("button", { name: "Duplicate item 1" }));
    expect(screen.getByText("2 items")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save donation" }));
    await screen.findByText("Donation recorded", {}, SETTLE);
    const [first, second] = createDonationActionMock.mock.calls[0][0].items;
    expect(second).toMatchObject({
      description: "Burton gloves",
      categoryKey: "jacket",
      condition: "good",
    });
    expect(first.assetTag).toBe("B7K2QX");
    expect(second.assetTag).toBeUndefined();
  });

  test("Enter in a row's text box adds the next row instead of saving", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    await user.type(
      screen.getByLabelText(labelText("Item description")),
      "Jacket{Enter}",
    );

    expect(createDonationActionMock).not.toHaveBeenCalled();
    expect(screen.getByText("Item 2")).toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getAllByLabelText(labelText("Item description"))[1],
    );
  });

  test("every required item field is marked, Condition included", async () => {
    const user = userEvent.setup();
    await openModal(user);
    await fillDonorAndContinue(user, "Jane Donor");

    expect(screen.getByText("Required")).toBeInTheDocument();
    for (const name of ["Item description", "Item category", "Condition"]) {
      const label = screen.getAllByText(name, { selector: "label" }).at(0);
      expect(
        label?.querySelector('[data-slot="field-required"]'),
      ).not.toBeNull();
    }
  });
});
