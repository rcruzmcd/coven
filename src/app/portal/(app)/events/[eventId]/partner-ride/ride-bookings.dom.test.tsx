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
const add = mock(async () => ({ success: true, email: "sent" }));
const release = mock(async () => ({ success: true }));
const cancelPaid = mock(async () => ({ success: true }));
const refund = mock(async () => ({ success: true }));
const remind = mock(async () => ({ success: true, recipients: 1 }));
const waiver = mock(async () => ({ success: true }));
const updateRiders = mock(async () => ({ success: true }));
mock.module("../../partner-ride-actions", () => ({
  addRideBookingAction: add,
  cancelPaidRideAction: cancelPaid,
  confirmRidePaymentAction: confirm,
  releaseRideSeatsAction: release,
  resendRideInstructionsAction: mock(),
  sendRideRemindersAction: remind,
  setRideRefundAction: refund,
  setRiderWaiverAction: waiver,
  undoRideConfirmationAction: mock(),
  updateBookingRidersAction: updateRiders,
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
    status: "requested",
    requestedAt: "2026-12-01T00:00:00Z",
    paymentReportedAt: null,
    confirmedAt: null,
    confirmedByName: null,
    instructionsSentAt: null,
    lastRemindedAt: null,
    refundedAt: null,
    refundKeptAt: null,
    refundSettledByName: null,
    pastDeadline: false,
    detailsMissing: false,
    needsWaiver: true,
    riders: [
      {
        id: `rider-${id}`,
        name: `Rider ${id}`,
        email: "r@example.test",
        phone: "212 555 0100",
        stop: null,
        waiverCompletedAt: null,
        waiverMarkedByName: null,
        waiverGuardianName: null,
        waiverLinkSentAt: null,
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
  hasWaiver: true,
  waiverSource: "company",
  minorsAllowed: false,
  stops: [],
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
      eventOver={false}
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
  add.mockClear();
  release.mockClear();
  cancelPaid.mockClear();
  refund.mockClear();
  waiver.mockClear();
  remind.mockClear();
});
afterEach(cleanup);

describe("RideBookings", () => {
  test("our own waiver is a record of who accepted, with nothing to tick (#2015)", () => {
    const cai = ride.bookings[2];
    show({
      ride: {
        ...ride,
        waiverSource: "organization",
        bookings: [
          {
            ...cai,
            riders: [
              {
                ...cai.riders[0],
                waiverCompletedAt: "2026-12-05T17:00:00Z",
                waiverGuardianName: "Pat",
              },
              {
                ...cai.riders[0],
                id: "second",
                waiverLinkSentAt: "2026-12-04T17:00:00Z",
              },
            ],
          },
        ],
      },
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.getByText(/^Accepted .* by Pat, parent or guardian$/),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Link sent /)).toBeInTheDocument();
  });

  test("counts riders at each stop, filters by one, and edits a booking's riders", async () => {
    const stops = [
      { key: "bk", label: "Brooklyn", address: null, departsAt: null },
      { key: "usq", label: "Union Square", address: null, departsAt: null },
    ];
    const atStop = (row: StaffRideBooking, stop: string | null) => ({
      ...row,
      detailsMissing: stop === null,
      riders: row.riders.map((rider) => ({ ...rider, stop })),
    });
    const [uma, pia, cai] = ride.bookings;
    search = "stop=bk";
    show({
      ride: {
        ...ride,
        stops,
        bookings: [atStop(uma, "bk"), atStop(pia, null), atStop(cai, "bk")],
      },
    });
    const counts = screen.getByRole("region", { name: "Riders at each stop" });
    expect(counts).toHaveTextContent("Brooklyn2 (1 confirmed, 1 not yet)");
    expect(counts).toHaveTextContent("No stop chosen1");
    expect(rowNames()).toEqual(["Uma", "Cai"]);

    await userEvent.click(
      screen.getByRole("button", { name: "More actions for Uma" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Edit riders" }),
    );
    const name = await screen.findByLabelText(/Full name/);
    await userEvent.clear(name);
    await userEvent.type(name, "Una");
    await userEvent.click(screen.getByRole("button", { name: "Save riders" }));
    expect(updateRiders).toHaveBeenCalledWith({
      eventId: "e1",
      bookingId: "Uma",
      riders: [expect.objectContaining({ name: "Una", stop: "bk" })],
    });
  });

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
    expect(dialog.textContent).toContain("Check that it arrived by Venmo.");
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
      "nothing will be sent",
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

  test("cancelling a paid ride says what is owed, then does it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(
      screen.getByRole("button", { name: "More actions for Cai" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Cancel ride" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("$45.00 is marked as a refund due");
    await user.click(
      within(dialog).getByRole("button", { name: "Cancel ride" }),
    );
    await waitFor(() =>
      expect(cancelPaid).toHaveBeenCalledWith({
        eventId: "e1",
        bookingId: "Cai",
      }),
    );
  });

  test("a refund due can be marked made or not being made, and taken back", async () => {
    const user = userEvent.setup();
    const paid = {
      status: "cancelled",
      confirmedAt: "2026-12-02T00:00:00Z",
    } as const;
    show({
      ride: {
        ...ride,
        bookings: [
          booking("Due", paid),
          booking("Back", { ...paid, refundedAt: "2026-12-03T00:00:00Z" }),
          booking("Never", { status: "cancelled" }),
        ],
      },
    });
    expect(
      screen.queryByRole("button", { name: "More actions for Never" }),
    ).toBeNull();

    const choose = async (name: string, item: string, action: string) => {
      await user.click(
        screen.getByRole("button", { name: `More actions for ${name}` }),
      );
      await user.click(await screen.findByRole("menuitem", { name: item }));
      await user.click(await screen.findByRole("button", { name: action }));
    };
    await choose("Due", "Not refunding", "Keep payment");
    await waitFor(() =>
      expect(refund).toHaveBeenLastCalledWith({
        eventId: "e1",
        bookingId: "Due",
        outcome: "kept",
      }),
    );
    await choose("Back", "Mark refund due again", "Mark refund due");
    await waitFor(() =>
      expect(refund).toHaveBeenLastCalledWith({
        eventId: "e1",
        bookingId: "Back",
        outcome: "due",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Mark Due refunded" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Mark refunded" }),
    );
    await waitFor(() =>
      expect(refund).toHaveBeenLastCalledWith({
        eventId: "e1",
        bookingId: "Due",
        outcome: "refunded",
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

  test("seats for somebody who already paid can be added without rider details", async () => {
    const user = userEvent.setup();
    show({
      ride: {
        ...ride,
        waiverSource: "organization",
        stops: [
          { key: "union", label: "Union Sq", address: null, departsAt: null },
        ],
      },
      candidates: [
        {
          registrationId: "reg-fay",
          name: "Fay",
          partySize: 1,
          hasEmail: true,
          email: "fay@example.test",
          phone: "",
        },
      ],
    });
    await user.click(screen.getByRole("button", { name: "+ Add a booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Fay/ }));
    expect(within(dialog).getByLabelText(/Phone/)).toBeTruthy();

    await user.click(
      within(dialog).getByRole("checkbox", { name: "They've already paid" }),
    );
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "Ask them for the riders' details",
      }),
    );
    expect(within(dialog).queryByLabelText(/Phone/)).toBeNull();
    expect(dialog.textContent).toContain("How did they pay?");
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Email them a link to fill in the details",
      }),
    ).toBeTruthy();

    await user.click(
      within(dialog).getByRole("button", { name: "Add booking" }),
    );
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith({
        eventId: "e1",
        registrationId: "reg-fay",
        request: { seats: 1, riders: [], paymentMethod: "venmo" },
        detailsLater: true,
        paid: true,
        email: true,
      }),
    );
  });

  test("reminders count each group and send the group, not a list", async () => {
    const user = userEvent.setup();
    show({
      ride: {
        ...ride,
        bookings: [
          ...ride.bookings,
          booking("Rae", { lastRemindedAt: new Date().toISOString() }),
        ],
      },
    });
    await user.click(screen.getByRole("button", { name: "Send reminders" }));
    const dialog = await screen.findByRole("dialog");
    const status = () => within(dialog).getByRole("status").textContent;
    expect(status()).toBe(
      "This will email 1 registrant; 1 was reminded in the last 24 hours.",
    );
    expect(dialog.textContent).toContain("Reminder: pay for your ride");
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Include anyone/ }),
    );
    expect(status()).toBe("This will email 2 registrants.");

    await user.click(
      within(dialog).getByRole("radio", { name: "Waiver outstanding" }),
    );
    expect(dialog.textContent).toContain("Reminder: complete the waiver");
    await user.click(
      within(dialog).getByRole("button", { name: "Send to 1 registrant" }),
    );
    await waitFor(() =>
      expect(remind).toHaveBeenCalledWith({
        eventId: "e1",
        batchId: expect.any(String),
        group: "waiver",
        includeRecent: true,
      }),
    );
  });

  test("reminders are off once the event is over, and absent without the role", () => {
    show({ eventOver: true });
    const button = screen.getByRole("button", { name: "Send reminders" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    show({ canEmail: false });
    expect(screen.queryByRole("button", { name: "Send reminders" })).toBeNull();
  });
});
