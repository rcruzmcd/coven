import { describe, expect, test } from "bun:test";
import {
  parseDonationInput,
  validateDonationItems,
  type CreateDonationInput,
} from "./donation-form";

const validItem = {
  description: "Jacket",
  categoryKey: "jacket",
  condition: "good",
};

const validInput: CreateDonationInput = {
  isAnonymous: false,
  donorName: "Jane Donor",
  sourceType: "individual",
  items: [validItem],
};

describe("parseDonationInput", () => {
  test("requires a donor unless anonymous", () => {
    expect(parseDonationInput({ ...validInput, donorName: "" })).toEqual({
      error: "Pick a donor, or mark the donation anonymous.",
      field: "donorId",
    });
  });

  test("passes a picked donor and drops the typed-in fields (#1592)", () => {
    const result = parseDonationInput({
      ...validInput,
      donorId: "person-1",
      donorName: "",
      donorEmail: "typed@example.com",
      notes: " Dropped at the door ",
    });
    expect("data" in result && result.data).toMatchObject({
      p_donor_id: "person-1",
      p_donor_name: null,
      p_donor_email: null,
      p_notes: "Dropped at the door",
    });
  });

  test("an anonymous donation names no donor, even one picked first", () => {
    const result = parseDonationInput({
      ...validInput,
      isAnonymous: true,
      donorId: "person-1",
    });
    expect("data" in result && result.data).toMatchObject({
      p_donor_id: null,
      p_donor_name: null,
      p_donor_is_anonymous: true,
    });
  });

  test("defaults the source of a typed-in donor to individual", () => {
    const result = parseDonationInput({
      ...validInput,
      sourceType: undefined,
    });
    expect("data" in result && result.data.p_donor_source_type).toBe(
      "individual",
    );
  });

  test("allows an empty donor name when anonymous", () => {
    const result = parseDonationInput({
      ...validInput,
      isAnonymous: true,
      donorName: "",
    });
    expect("data" in result && result.data.p_donor_name).toBeNull();
  });

  test("rejects an invalid source type", () => {
    expect(parseDonationInput({ ...validInput, sourceType: "crypto" })).toEqual(
      {
        error: "Select a valid donor source.",
        field: "sourceType",
      },
    );
  });

  test("requires at least one item", () => {
    expect(parseDonationInput({ ...validInput, items: [] })).toEqual({
      error: "Add at least one item to the donation.",
      field: "items",
    });
  });

  test("requires each item's description", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, description: "" }],
      }),
    ).toMatchObject({
      error: "Item 1: description is required.",
      field: "items.0.description",
    });
  });

  test("requires each item's category", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, categoryKey: "" }],
      }),
    ).toMatchObject({
      error: "Item 1: category is required.",
      field: "items.0.categoryKey",
    });
  });

  test("requires the free-text detail when an item's category is Other", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, categoryKey: "other" }],
      }),
    ).toMatchObject({
      error: "Item 1: describe the item when the category is Other.",
      field: "items.0.categoryDetail",
    });
  });

  test("accepts an Other item that carries a detail", () => {
    const result = parseDonationInput({
      ...validInput,
      items: [
        { ...validItem, categoryKey: "other", categoryDetail: "Ski poles" },
      ],
    });
    expect("data" in result && result.data.p_items[0]).toMatchObject({
      category_key: "other",
      type: "Ski poles",
    });
  });

  test("rejects an invalid item condition", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, condition: "mint" }],
      }),
    ).toMatchObject({
      error: "Item 1: select a valid condition.",
      field: "items.0.condition",
    });
  });

  test("rejects a negative item face value", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, faceValue: -5 }],
      }),
    ).toMatchObject({
      error: "Item 1: face value must be a positive number.",
      field: "items.0.faceValue",
    });
  });

  test("rejects an invalid item intended use", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, intendedUse: "sale" }],
      }),
    ).toMatchObject({
      error: "Item 1: select a valid intended use.",
      field: "items.0.intendedUse",
    });
  });

  test("defaults an omitted intended use to the gear library", () => {
    const result = parseDonationInput(validInput);
    expect("data" in result && result.data.p_items[0].intended_use).toBe(
      "gear_library",
    );
  });

  test("labels the failing item by position for multi-item donations", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [validItem, { ...validItem, description: "" }],
      }),
    ).toMatchObject({
      error: "Item 2: description is required.",
      field: "items.1.description",
    });
  });

  test("maps valid input to rpc args", () => {
    const result = parseDonationInput({
      ...validInput,
      donorEmail: "jane@example.com",
      eventId: "event-1",
      items: [{ ...validItem, size: "M", faceValue: 40 }],
    });
    expect(result).toEqual({
      data: {
        p_donor_name: "Jane Donor",
        p_donor_is_anonymous: false,
        p_donor_source_type: "individual",
        p_donor_email: "jane@example.com",
        p_donor_phone: null,
        p_donor_notes: null,
        p_items: [
          {
            description: "Jacket",
            size: "M",
            category_key: "jacket",
            type: null,
            gender: null,
            condition: "good",
            face_value: 40,
            intended_use: "gear_library",
            notes: null,
            giveaway_tier: null,
            photo_url: null,
            asset_tag: null,
            barcode: null,
          },
        ],
        p_event_id: "event-1",
        p_donated_at: null,
        p_donor_id: null,
        p_notes: null,
      },
    });
  });

  test("passes a photo URL through to the rpc args", () => {
    const result = parseDonationInput({
      ...validInput,
      items: [
        {
          ...validItem,
          photoUrl:
            "  https://abcdefgh.supabase.co/storage/v1/object/public/gear-photos/t/p.jpg  ",
        },
      ],
    });
    expect("data" in result && result.data.p_items[0].photo_url).toBe(
      "https://abcdefgh.supabase.co/storage/v1/object/public/gear-photos/t/p.jpg",
    );
  });

  // A legacy Google Drive share link stays valid -- pasting one is not a
  // regression now that the field also uploads.
  test("accepts an external link", () => {
    const result = parseDonationInput({
      ...validInput,
      items: [
        { ...validItem, photoUrl: "https://drive.google.com/file/d/ABC/view" },
      ],
    });
    expect("data" in result && result.data.p_items[0].photo_url).toBe(
      "https://drive.google.com/file/d/ABC/view",
    );
  });

  test("rejects a photo value that isn't an http(s) URL", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [validItem, { ...validItem, photoUrl: "javascript:alert(1)" }],
      }),
    ).toMatchObject({
      error: "Item 2: the photo link must start with http:// or https://.",
      field: "items.1.photoUrl",
    });
  });

  test("passes a scanned label (upper-cased) and barcode through (#1420)", () => {
    const result = parseDonationInput({
      ...validInput,
      items: [{ ...validItem, assetTag: " k7m2qx ", barcode: "012345678905" }],
    });
    expect("data" in result && result.data.p_items[0]).toMatchObject({
      asset_tag: "K7M2QX",
      barcode: "012345678905",
    });
  });

  test("rejects one label on two items (#1420)", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [
          { ...validItem, assetTag: "K7M2QX" },
          { ...validItem, assetTag: "k7m2qx" },
        ],
      }),
    ).toMatchObject({
      error: "Item 2: label K7M2QX is already on another item.",
      field: "items.1.assetTag",
    });
  });

  test("rejects a barcode that is not 8 to 14 digits (#1420)", () => {
    expect(
      parseDonationInput({
        ...validInput,
        items: [{ ...validItem, barcode: "12AB" }],
      }),
    ).toMatchObject({
      error: "Item 1: a barcode is 8 to 14 digits.",
      field: "items.0.barcode",
    });
  });
});

// #1975: every problem on one save, not one per save.
describe("validateDonationItems", () => {
  test("reports every problem across every item, in item order", () => {
    expect(
      validateDonationItems([
        { description: "", categoryKey: "", condition: "" },
        validItem,
        { ...validItem, categoryKey: "other", faceValue: -1 },
      ]),
    ).toEqual([
      {
        field: "items.0.description",
        error: "Item 1: description is required.",
      },
      { field: "items.0.categoryKey", error: "Item 1: category is required." },
      {
        field: "items.0.condition",
        error: "Item 1: condition is required.",
      },
      {
        field: "items.2.categoryDetail",
        error: "Item 3: describe the item when the category is Other.",
      },
      {
        field: "items.2.faceValue",
        error: "Item 3: face value must be a positive number.",
      },
    ]);
  });

  test("is empty for valid items", () => {
    expect(validateDonationItems([validItem, validItem])).toEqual([]);
  });
});

describe("parseDonationInput with several invalid items", () => {
  test("returns all of them, the first as error/field", () => {
    const result = parseDonationInput({
      ...validInput,
      items: [
        { ...validItem, condition: "" },
        { ...validItem, description: " " },
      ],
    });
    expect(result).toEqual({
      error: "Item 1: condition is required.",
      field: "items.0.condition",
      errors: [
        {
          field: "items.0.condition",
          error: "Item 1: condition is required.",
        },
        {
          field: "items.1.description",
          error: "Item 2: description is required.",
        },
      ],
    });
  });
});
