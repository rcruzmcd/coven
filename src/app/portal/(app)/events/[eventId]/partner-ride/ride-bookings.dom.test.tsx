import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventRide, StaffRideBooking } from "@/lib/partner-ride-bookings";

let search = "";
mock.module("next/navigation", () => ({
  redirect: () => {},
  notFound: () => {},
  usePathname: () => "/portal/events/e1/partner-ride",
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(search),
}));

const confirm = mock(async () => ({ success: true, email: "sent" }));
const release = mock(async () => ({ success: true }));
const waiver = mock(async () => ({ success: true }));
mock.module("../../partner-ride-actions", () => ({
  addRideBookingAction: mock(),
  confirmRidePaymentAction: confirm,
  releaseRideSeatsAction: release,
  resendRideInstructionsAction: mock(),
  setRiderWaiverAction: waiver,
  undoRideConfirmationAction: mock(),
  updateEventPartnerRideAction: mock(),
  updateRidePaymentMethodsAction: mock(),
}));

const { RideBookings } = await import("./ride-bookings");

function booking(
  id: string,
  extra: Partial<StaffRideBooking> = {},
): StaffRideBooking {
  return {
    id,
    registrationId: `reg-${id}`,
    name: id,
    hasEmail: true,
    seats: 1,
    amount: 45,
    paymentMethod: "Venmo",
    referenceCode: `RIDE-${id}`,
    status: "requested",
    requestedAt: "2026-12-01T00:00:00Z",
    paymentReportedAt: null,
    confirmedAt: null,
    confirmedByName: null,
    instructionsSentAt: null,
    refundedAt: null,
    pastDeadline: false,
    riders: [
      {
        id: `rider-${id}`,
        name: `Rider ${id}`,
        waiverCompletedAt: null,
        waiverMarkedByName: null,
      },
    ],
    ...extra,
  };
}

const ride: NonNullable<EventRide> = {
  companyName: "Snow Bus Co",
  seats: 10,
  pricePerSeat: 45,
  paymentDeadline: "2026-12-20T17:00:00Z",
  paymentMethods: [
    { key: "venmo", label: "Venmo", handle: "@org", instructions: "" },
  ],
  bookings: [
    booking("Uma"),
    booking("Pia", { status: "payment_reported" }),
    booking("Cai", {
      status: "confirmed",
      confirmedAt: "2026-12-02T00:00:00Z",
    }),
  ],
};

function show(props: Partial<Parameters<typeof RideBookings>[0]> = {}) {
  return render(
    <RideBookings
      eventId="e1"
      eventName="Snow Day"
      startsAt="2026-12-21T17:00:00Z"
      timezone="America/New_York"
      ride={ride}
      candidates={[]}
      canManage
      canEmail
      emailEnabled
      {...props}
    />,
  );
}

const rowNames = () =>
  screen
    .getAllByRole("link")
    .map((link) => link.textContent)
    .filter((text) => ["Uma", "Pia", "Cai"].includes(text ?? ""));

beforeEach(() => {
  search = "";
  confirm.mockClear();
  release.mockClear();
  waiver.mockClear();
});
afterEach(cleanup);

describe("RideBookings", () => {
  test("shows the filter the URL names, with counts on each", () => {
    search = "show=to-check";
    show();
    expect(rowNames()).toEqual(["Pia"]);
    const pressed = screen.getByRole("button", { name: "To check (1)" });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Unpaid (1)" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Showing 1 of 3");
  });

  test("confirming says what will be emailed, then does it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(
      screen.getByRole("button", { name: "Confirm payment from Pia" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("RIDE-Pia");
    expect(dialog.textContent).toContain("They'll be emailed");
    expect(confirm).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm payment" }),
    );
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith({ eventId: "e1", bookingId: "Pia" }),
    );
  });

  test("with email off, confirming says nothing will be sent", async () => {
    const user = userEvent.setup();
    show({ emailEnabled: false });
    await user.click(
      screen.getByRole("button", { name: "Confirm payment from Uma" }),
    );
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "won't be sent",
    );
    expect(screen.queryByRole("button", { name: /^Resend/ })).toBeNull();
  });

  test("releasing warns about someone who said they paid", async () => {
    const user = userEvent.setup();
    show();
    await user.click(
      screen.getByRole("button", { name: "More actions for Pia" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Release seats" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("They told you they've paid");
    await user.click(
      within(dialog).getByRole("button", { name: "Release seats" }),
    );
    await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  test("a confirmed booking whose email never went offers Resend, and ticks waivers", async () => {
    const user = userEvent.setup();
    show();
    expect(
      screen.getByRole("button", { name: "Resend instructions to Cai" }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("checkbox", { name: "Waiver done for Rider Cai" }),
    );
    await waitFor(() =>
      expect(waiver).toHaveBeenCalledWith({
        eventId: "e1",
        riderId: "rider-Cai",
        done: true,
      }),
    );
  });

  test("a view-only reader gets the list and no changes", () => {
    show({ canManage: false, canEmail: false });
    expect(rowNames()).toHaveLength(3);
    expect(
      screen.queryByRole("button", { name: /Confirm payment/ }),
    ).toBeNull();
    expect(screen.queryByText("Download riders (CSV)")).toBeNull();
    expect(
      screen
        .getByRole("checkbox", { name: "Waiver done for Rider Cai" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });
});
