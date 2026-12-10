import { describe, expect, test } from "bun:test";
import {
  parseDonationEdit,
  type DonationEditInput,
  type DonationItemEdit,
} from "./donation-edit-form";

function input(overrides: Partial<DonationEditInput> = {}): DonationEditInput {
  return {
    donatedAt: "2026-05-01",
    notes: "",
    eventId: "",
    updates: [],
    additions: [],
    removals: [],
    ...overrides,
  };
}

function itemEdit(overrides: Partial<DonationItemEdit> = {}): DonationItemEdit {
  return {
    id: "item-1",
    description: "Jacket",
    categoryId: "cat-1",
    categoryDetail: "",
    categoryIsOther: false,
    size: "",
    gender: "",
    condition: "good",
    faceValue: "",
    intendedUse: "gear_library",
    notes: "",
    ...overrides,
  };
}

describe("parseDonationEdit", () => {
  test("requires a date received", () => {
    expect(parseDonationEdit(input({ donatedAt: "" }))).toMatchObject({
      error: "Date received is required.",
    });
  });

  test("rejects an unparseable date", () => {
    expect(parseDonationEdit(input({ donatedAt: "nope" }))).toMatchObject({
      error: "Enter a valid date received.",
    });
  });

  test("binds the date straight through and trims notes (#1053)", () => {
    const result = parseDonationEdit(
      input({ notes: "  Dropped off  ", eventId: "event-1" }),
    );
    expect("data" in result && result.data).toMatchObject({
      p_donated_at: "2026-05-01",
      p_notes: "Dropped off",
      p_event_id: "event-1",
    });
  });

  test("an empty event and empty notes are null", () => {
    const result = parseDonationEdit(input());
    expect("data" in result && result.data).toMatchObject({
      p_notes: null,
      p_event_id: null,
    });
  });

  test("shapes an item edit, dropping the detail of a non-Other category", () => {
    const result = parseDonationEdit(
      input({
        updates: [
          itemEdit({ categoryDetail: "stale", faceValue: "12.5", size: " M " }),
        ],
      }),
    );
    expect("data" in result && result.data.p_updates).toEqual([
      {
        id: "item-1",
        description: "Jacket",
        category_id: "cat-1",
        type: null,
        size: "M",
        gender: null,
        condition: "good",
        face_value: 12.5,
        intended_use: "gear_library",
        notes: null,
      },
    ]);
  });

  test("an Other item needs its detail", () => {
    expect(
      parseDonationEdit(
        input({ updates: [itemEdit({ categoryIsOther: true })] }),
      ),
    ).toMatchObject({
      error: "Jacket: describe the item when the category is Other.",
    });
  });

  test("rejects a negative face value on an edited item", () => {
    expect(
      parseDonationEdit(input({ updates: [itemEdit({ faceValue: "-1" })] })),
    ).toMatchObject({ error: "Jacket: face value must be a positive number." });
  });

  test("a removal needs a reason", () => {
    expect(
      parseDonationEdit(input({ removals: [{ id: "item-1", reason: "  " }] })),
    ).toEqual({ error: "Say why each item is being removed." });
  });

  test("names every problem with added items, keyed like intake's", () => {
    const result = parseDonationEdit(
      input({
        additions: [
          { description: "", categoryKey: "jacket", condition: "good" },
          { description: "Gloves", categoryKey: "", condition: "good" },
        ],
      }),
    );
    expect("errors" in result && result.errors?.map((e) => e.field)).toEqual([
      "items.0.description",
      "items.1.categoryKey",
    ]);
  });

  test("shapes added items as intake does", () => {
    const result = parseDonationEdit(
      input({
        additions: [
          {
            description: " Gloves ",
            categoryKey: "gloves",
            condition: "new",
            assetTag: "ab12cd",
          },
        ],
      }),
    );
    expect("data" in result && result.data.p_additions[0]).toMatchObject({
      description: "Gloves",
      category_key: "gloves",
      asset_tag: "AB12CD",
      intended_use: "gear_library",
    });
  });
});
