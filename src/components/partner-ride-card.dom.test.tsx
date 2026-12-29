import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = mock(() => {});
mock.module("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type Result = { success: true } | { error: string };
const requestRide = mock<(...args: unknown[]) => Promise<Result>>(async () => ({
  success: true,
}));
const reportPayment = mock<(...args: unknown[]) => Promise<Result>>(
  async () => ({ success: true }),
);
const cancelRide = mock<(...args: unknown[]) => Promise<Result>>(async () => ({
  success: true,
}));
mock.module("@/app/(public)/events/ride-request-actions", () => ({
  requestRideAction: requestRide,
  reportRidePaymentAction: reportPayment,
  cancelRideAction: cancelRide,
}));

const { PartnerRideCard } = await import("./partner-ride-card");
import {
  RIDE_SEPARATE_FROM_CARPOOL,
  type RegistrantRide,
  type RideBooking,
  type RideOffer,
} from "@/lib/partner-ride-request";

const TARGET = { kind: "link", token: "t" } as const;
const NOTICE = ["Your seat isn't confirmed until we have your payment."];
const VENMO = {
  key: "venmo",
  label: "Venmo",
  handle: "@org-pays",
  instructions: "Friends and family, please.",
};
const BOOKING: RideBooking = {
  status: "requested",
  companyName: "Snow Bus Co",
  pickupDetails: "Union Square, 6 AM",
  returnDetails: null,
  seats: 2,
  amount: 90,
  paymentDeadline: "2027-01-10T17:00:00Z",
  referenceCode: "RIDE-ABC234",
  paymentMethod: VENMO,
  riders: [
    { name: "Ana", waiverCompleted: true },
    { name: "Ben", waiverCompleted: false },
  ],
  waiverUrl: null,
  waiverInstructions: null,
};
const OFFER: RideOffer = {
  companyName: "Snow Bus Co",
  pickupDetails: null,
  returnDetails: null,
  pricePerSeat: 45,
  seatsLeft: 5,
  paymentDeadline: "2027-01-10T17:00:00Z",
  deadlinePassed: false,
  timeZone: "America/New_York",
  paymentMethods: [VENMO],
};

function show(ride: Partial<RegistrantRide>, besideCarpool = false) {
  render(
    <PartnerRideCard
      target={TARGET}
      orgName="Chatter Snow"
      notice={NOTICE}
      besideCarpool={besideCarpool}
      ride={{
        booking: null,
        offer: null,
        partySize: 2,
        timeZone: "America/New_York",
        ...ride,
      }}
    />,
  );
}

const booking = (extra: Partial<RideBooking>) => ({
  booking: { ...BOOKING, ...extra },
});

beforeEach(() => {
  for (const fn of [requestRide, reportPayment, cancelRide, refresh]) {
    fn.mockClear();
  }
});

describe("PartnerRideCard (#2004)", () => {
  test("requested: how to pay, that it isn't confirmed, and I've paid", async () => {
    show(booking({}));
    for (const text of [
      "$90.00",
      "Venmo: @org-pays",
      "RIDE-ABC234",
      /^Jan 10, 2027.*12:00 PM EST$/,
      "Friends and family, please.",
    ]) {
      expect(screen.getByText(text)).toBeVisible();
    }
    expect(screen.getByRole("status")).toHaveTextContent("not confirmed");
    expect(screen.queryByRole("link")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "I've paid" }));
    expect(reportPayment).toHaveBeenCalledWith(TARGET);
    expect(refresh).toHaveBeenCalled();
  });

  test("payment reported: being checked, with nothing left to report", () => {
    show(booking({ status: "payment_reported" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "We're checking your payment",
    );
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel ride" })).toBeVisible();
  });

  test("confirmed: the waiver and each rider's, and no way to cancel here", () => {
    show(
      booking({
        status: "confirmed",
        waiverUrl: "https://bus.example/waiver",
        waiverInstructions: "Bring ID",
      }),
    );
    expect(
      screen.getByRole("link", { name: "Open the waiver" }),
    ).toHaveAttribute("href", "https://bus.example/waiver");
    expect(screen.getByText("Bring ID")).toBeVisible();
    expect(screen.getByText("· Waiver done")).toBeVisible();
    expect(screen.getByText("· Waiver not marked done yet")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/contact Chatter Snow/)).toBeVisible();
  });

  test("cancelled: says so, says they are still registered, and offers seats again", () => {
    show({ ...booking({ status: "cancelled" }), offer: OFFER });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your ride was cancelled. You're still registered",
    );
    expect(screen.queryByText("RIDE-ABC234")).toBeNull();
    expect(screen.getByRole("button", { name: "Request seats" })).toBeVisible();
  });

  test("cancelling says the registration stays, and shows a refusal", async () => {
    cancelRide.mockResolvedValueOnce({ error: "Already confirmed." });
    show(booking({}));
    await userEvent.click(screen.getByRole("button", { name: "Cancel ride" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("still be registered");
    await userEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (button) => button.textContent === "Cancel ride",
      )!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Already confirmed.",
    );
  });

  test("an offer takes a request for up to the party", async () => {
    show({ offer: OFFER });
    const seats = screen.getByLabelText(/Ride seats/);
    expect(seats).toHaveAttribute("max", "2");
    await userEvent.clear(seats);
    await userEvent.type(seats, "2");
    await userEvent.type(screen.getByLabelText(/Rider 1's name/), "Ana");
    await userEvent.type(screen.getByLabelText(/Rider 2's name/), "Ben");
    await userEvent.click(
      screen.getByRole("button", { name: "Request seats" }),
    );
    expect(requestRide).toHaveBeenCalledWith(TARGET, {
      seats: 2,
      riderNames: ["Ana", "Ben"],
      paymentMethod: "venmo",
    });
  });

  test("a full ride says so and asks nothing", () => {
    show({ offer: { ...OFFER, seatsLeft: 0 } });
    expect(screen.getByText("This ride is full.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("beside a carpool, it says the two are different money", () => {
    show(booking({}), true);
    expect(screen.getByText(RIDE_SEPARATE_FROM_CARPOOL)).toBeVisible();
  });
});
