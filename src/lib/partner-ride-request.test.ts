import { describe, expect, test } from "bun:test";
import {
  maxRideSeats,
  newRideDraft,
  rideClosedReason,
  rideRequestError,
  rideRequestFrom,
  rideRpcParams,
  setRideFields,
  toRegistrantRide,
  toRideOffer,
  type RideOffer,
} from "./partner-ride-request";

const VENMO = {
  key: "venmo",
  label: "Venmo",
  handle: "@org",
  instructions: "",
};
const ZELLE = { key: "zelle", label: "Zelle", handle: "", instructions: "" };
const rider = (name: string, stop = "") => ({
  name,
  email: "rider@example.test",
  phone: "212 555 0100",
  stop,
});
const OFFER: RideOffer = {
  companyName: "Snow Bus Co",
  pickupDetails: null,
  returnDetails: null,
  stops: [],
  waiverSource: "company",
  minorsAllowed: false,
  pricePerSeat: 45,
  seatsLeft: 3,
  paymentDeadline: "2027-01-10T17:00:00Z",
  deadlinePassed: false,
  timeZone: "America/New_York",
  paymentMethods: [VENMO, ZELLE],
};

describe("asking for seats", () => {
  test("a party asks for itself, or for what is left", () => {
    expect(maxRideSeats(OFFER, 2)).toBe(2);
    expect(maxRideSeats(OFFER, 8)).toBe(3);
    // While the party size is being typed.
    expect(maxRideSeats(OFFER, Number.NaN)).toBe(1);
  });

  test("a new draft names the registrant, and picks the method only when it is the only one", () => {
    expect(newRideDraft(OFFER, { name: "Jane" })).toEqual({
      seats: "1",
      riders: [{ name: "Jane", email: "", phone: "", stop: "" }],
      paymentMethod: "",
    });
    expect(
      newRideDraft({ ...OFFER, paymentMethods: [VENMO] }).paymentMethod,
    ).toBe("venmo");
  });

  test("names beyond the seats asked for are left behind", () => {
    expect(
      rideRequestFrom({
        seats: "1",
        riders: [rider("Ana "), rider("Ben")],
        paymentMethod: "venmo",
      }),
    ).toEqual({ seats: 1, riders: [rider("Ana")], paymentMethod: "venmo" });
  });

  test("says what is wrong before the round trip", () => {
    const good = {
      seats: 2,
      riders: [rider("Ana"), rider("Ben")],
      paymentMethod: "venmo",
    };
    expect(rideRequestError(good, OFFER, 2)).toBeNull();
    expect(rideRequestError(good, OFFER, 1)).toContain("number attending");
    expect(rideRequestError(good, { ...OFFER, seatsLeft: 1 }, 2)).toContain(
      "enough seats",
    );
    expect(
      rideRequestError(
        { ...good, riders: [rider("Ana"), rider("")] },
        OFFER,
        2,
      ),
    ).toContain("name");
    expect(
      rideRequestError({ ...good, paymentMethod: "" }, OFFER, 2),
    ).toContain("pay");
  });

  test("the form round-trips to the RPC, and no ride sends nothing", () => {
    expect(rideRpcParams(new FormData())).toEqual({});
    const formData = new FormData();
    setRideFields(formData, {
      seats: 2,
      riders: [rider("Ana"), rider("Ben")],
      paymentMethod: "venmo",
    });
    expect(rideRpcParams(formData)).toEqual({
      p_ride_seats: 2,
      p_ride_riders: [rider("Ana"), rider("Ben")],
      p_ride_payment_method: "venmo",
    });
    // Refused by the RPC, never read as "no ride".
    formData.set("rideSeats", "two");
    expect(rideRpcParams(formData).p_ride_seats).toBe(0);
    // Riders gone missing are refused too, rather than booked by name alone.
    formData.delete("rideRiders");
    expect(rideRpcParams(formData).p_ride_riders).toEqual([]);
  });
});

test("closed is full or past the deadline", () => {
  expect(rideClosedReason(OFFER)).toBeNull();
  expect(rideClosedReason({ ...OFFER, seatsLeft: 0 })).toContain("full");
  expect(rideClosedReason({ ...OFFER, deadlinePassed: true })).toContain(
    "deadline",
  );
});

test("anything that is not a ride reads as none", () => {
  for (const raw of [
    null,
    undefined,
    "x",
    [],
    {},
    { booking: {}, offer: {} },
  ]) {
    expect(toRegistrantRide(raw)).toBeNull();
    expect(toRideOffer(raw)).toBeNull();
  }
});
