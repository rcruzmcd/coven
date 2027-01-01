import { describe, expect, test } from "bun:test";
import type { RideBooking } from "@/lib/partner-ride-request";
import {
  renderRideConfirmedEmail,
  renderRideReminderEmail,
  renderRideWaiverEmail,
  renderRideRequestEmail,
} from "./partner-ride-email";

const booking: RideBooking = {
  status: "confirmed",
  companyName: "Snow <Bus> Co",
  pickupDetails: "Union Square, 6 AM",
  returnDetails: null,
  stops: [],
  waiverSource: "company",
  minorsAllowed: false,
  deadlinePassed: false,
  started: false,
  seats: 1,
  amount: 45,
  paymentDeadline: "2026-12-20T17:00:00Z",
  paymentMethod: {
    key: "venmo",
    label: "Venmo",
    handle: "@org",
    instructions: "",
  },
  riders: [
    {
      name: "Ana",
      email: null,
      phone: null,
      stop: null,
      waiverCompleted: false,
    },
  ],
  waiverUrl: "https://bus.example/waiver?a=1&b=2",
  waiverInstructions: "Bring ID.\nArrive early.",
};

function message(extra: Partial<RideBooking> = {}) {
  return {
    firstName: "Ana",
    eventName: "Snow Day",
    siteUrl: "https://org.example",
    section: {
      booking: { ...booking, ...extra },
      orgName: "Example Org",
      notice: [],
      besideCarpool: false,
      timeZone: "America/New_York",
    },
  };
}

describe("renderRideConfirmedEmail", () => {
  test("carries the waiver link and instructions, escaped, and no payment ask", () => {
    const email = renderRideConfirmedEmail(message());
    expect(email.subject).toBe(
      "Your ride to Snow Day is confirmed: complete the waiver",
    );
    expect(email.text).toContain(
      "Open the waiver: https://bus.example/waiver?a=1&b=2",
    );
    expect(email.text).toContain("Bring ID.\nArrive early.");
    expect(email.html).toContain(
      'href="https://bus.example/waiver?a=1&amp;b=2"',
    );
    expect(email.html).toContain("Snow &lt;Bus&gt; Co");
    expect(email.text).not.toContain("Amount due");
  });

  test("says nothing about a waiver the ride doesn't have", () => {
    const email = renderRideConfirmedEmail(
      message({ waiverUrl: null, waiverInstructions: null }),
    );
    expect(email.subject).toBe("Your ride to Snow Day is confirmed");
    expect(email.text.toLowerCase()).not.toContain("waiver");
  });
});

test("seats staff added are emailed how to pay, with no link", () => {
  const email = renderRideRequestEmail({
    ...message({
      status: "requested",
      waiverUrl: null,
      waiverInstructions: null,
    }),
    url: null,
  });
  expect(email.text).toContain("Put the name you registered with");
  expect(email.text).not.toContain("tell us you've paid");
  expect(email.html).not.toContain("null");
});

describe("renderRideReminderEmail (#2007)", () => {
  const url = "https://org.example/events/e/1/answers?t=secret";

  test("a payment reminder says how to pay and never links the waiver", () => {
    const { subject, text } = renderRideReminderEmail({
      ...message({
        status: "requested",
        waiverUrl: null,
        waiverInstructions: null,
      }),
      group: "payment",
      url,
    });
    expect(subject).toBe("Reminder: pay for your ride to Snow Day");
    expect(text).toContain("Amount due: $45.00");
    expect(text).toContain("Put the name you registered with");
    expect(text).toContain(`tell us you've paid: ${url}`);
    // That one is coming, and never where it is.
    expect(text).not.toContain("bus.example");
  });

  test("a waiver reminder names who is missing and links the company's waiver", () => {
    const { text, html } = renderRideReminderEmail({
      ...message({
        riders: [
          {
            name: "Ana",
            email: null,
            phone: null,
            stop: null,
            waiverCompleted: true,
          },
          {
            name: "Ben",
            email: null,
            phone: null,
            stop: null,
            waiverCompleted: false,
          },
        ],
      }),
      group: "waiver",
      url,
    });
    expect(text).toContain("Still needed for: Ben");
    expect(text).toContain("Open the waiver: https://bus.example/waiver");
    expect(text).toContain(`See your ride: ${url}`);
    expect(text).not.toContain("Amount due");
    expect(html).toContain("Snow &lt;Bus&gt; Co");
  });
});

describe("the organization's own waiver (#2015)", () => {
  const own = (extra: Partial<RideBooking> = {}) =>
    message({
      waiverSource: "organization",
      waiverUrl: null,
      waiverInstructions: null,
      ...extra,
    });

  test("the confirmation says who still has to accept, and never the link", () => {
    const { text, subject } = renderRideConfirmedEmail(own());
    expect(subject).toContain("complete the waiver");
    expect(text).toContain("Still needed from: Ana.");
    expect(text).not.toContain("ride-waiver");
    const done = renderRideConfirmedEmail(
      own({ riders: [{ ...booking.riders[0], waiverCompleted: true }] }),
    );
    expect(done.text.toLowerCase()).not.toContain("waiver");
  });

  test("a rider's email is about them, whoever's inbox it reaches", () => {
    const send = (minorsAllowed: boolean) =>
      renderRideWaiverEmail({
        riderName: "Ana <b>",
        eventName: "Snow Day",
        companyName: "Snow Bus Co",
        orgName: "Example Org",
        minorsAllowed,
        url: "https://org.example/w?t=1",
        siteUrl: "https://org.example",
      });
    const { text, html } = send(true);
    expect(text).toContain("https://org.example/w?t=1");
    expect(text).toContain("parent or legal guardian");
    expect(html).toContain("Ana &lt;b&gt;");
    expect(send(false).text).not.toContain("guardian");
  });
});

describe("asking for riders' details", () => {
  const ask = (extra: Partial<RideBooking>) =>
    renderRideReminderEmail({
      ...message({ waiverUrl: null, waiverInstructions: null, ...extra }),
      group: "details",
      url: "https://org.example/answers?t=abc",
    });

  test("a paid ride is told its waiver follows, and isn't asked for money", () => {
    const email = ask({ waiverSource: "organization" });
    expect(email.subject).toBe(
      "Your ride to Snow Day: we need your riders' details",
    );
    expect(email.text).toContain(
      "Add your riders' details: https://org.example/answers?t=abc",
    );
    expect(email.text).toContain("hasn't accepted our current waiver");
    expect(email.html).toContain("accepted our current waiver");
    expect(email.text).not.toContain("Amount due");
  });

  test("an unpaid one is told how to pay as well", () => {
    const email = ask({ status: "requested", waiverSource: "organization" });
    expect(email.text).toContain("Amount due: $45.00");
    expect(email.text).not.toContain("current waiver");
  });
});
