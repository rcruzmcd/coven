import { describe, expect, test } from "bun:test";
import {
  parsePartnerRideForm,
  parseRidePrice,
  partnerRideGaps,
  type PartnerRide,
} from "./partner-ride";

function form(fields: Record<string, string> = {}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries({
    companyName: "Snow Bus Co",
    pricePerSeat: "45",
    seats: "50",
    ...fields,
  })) {
    formData.set(key, value);
  }
  return formData;
}

describe("parseRidePrice", () => {
  test("reads dollars and cents, and refuses anything else", () => {
    expect(parseRidePrice("$1,045.50")).toBe(1045.5);
    for (const raw of ["", "0", "-5", "4.555", "free", "999999999"]) {
      expect(parseRidePrice(raw)).toBeNull();
    }
  });
});

describe("parsePartnerRideForm", () => {
  test("keeps every ticked method, and a blank deadline as none", () => {
    const formData = form({ companyName: " Snow Bus Co " });
    formData.append("paymentMethods", "venmo");
    formData.append("paymentMethods", "zelle");
    expect(parsePartnerRideForm(formData)).toMatchObject({
      data: {
        companyName: "Snow Bus Co",
        pricePerSeat: 45,
        seats: 50,
        paymentDeadline: null,
        paymentMethods: ["venmo", "zelle"],
      },
    });
  });

  test("refuses a missing company, a bad price, seats, deadline or long text", () => {
    for (const fields of <Record<string, string>[]>[
      { companyName: " " },
      { pricePerSeat: "0" },
      { seats: "0" },
      { seats: "2.5" },
      { seats: "1001" },
      { paymentDeadline: "soon" },
      { pickupDetails: "x".repeat(1001) },
      { stops: "not json" },
      { waiverSource: "theirs" },
    ]) {
      expect(parsePartnerRideForm(form(fields))).toHaveProperty("error");
    }
  });
});

describe("partnerRideGaps", () => {
  const ride: PartnerRide = {
    company_name: "Snow Bus Co",
    pickup_details: null,
    return_details: null,
    price_per_seat: 45,
    seats: 50,
    payment_deadline: null,
    payment_methods: ["venmo"],
    waiver_url: "https://bus.example/waiver",
    waiver_instructions: null,
    stops: [],
    waiver_source: "company",
  };
  const venmo = { key: "venmo", label: "Venmo", handle: "", instructions: "" };

  test("nothing missing", () => {
    expect(partnerRideGaps(ride, [venmo], false)).toEqual([]);
  });

  test("a method the organization has since removed counts as none", () => {
    expect(partnerRideGaps(ride, [], false)).toHaveLength(1);
    expect(
      partnerRideGaps({ ...ride, waiver_url: null }, [], false),
    ).toHaveLength(2);
  });

  test("our own waiver has to be in force, and no waiver needs nothing", () => {
    const own = { ...ride, waiver_url: null, waiver_source: "organization" };
    expect(partnerRideGaps(own, [venmo], false)[0]).toContain("Publish");
    expect(partnerRideGaps(own, [venmo], true)).toEqual([]);
    expect(
      partnerRideGaps({ ...own, waiver_source: "none" }, [venmo], false),
    ).toEqual([]);
  });
});
