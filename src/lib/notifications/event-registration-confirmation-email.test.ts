import { RIDE_LINK_LABEL } from "@/lib/notifications/partner-ride-email";
import { RIDE_SEPARATE_FROM_CARPOOL } from "@/lib/partner-ride-request";
import { describe, expect, test } from "bun:test";
import {
  renderEventRegistrationConfirmationEmail,
  type EventRegistrationConfirmation,
} from "./event-registration-confirmation-email";
import { autoReplyDefaults } from "@/lib/notifications/auto-replies";
import { requireAutoReplyDefinition } from "@/lib/notifications/auto-reply-email";
import { EVENT_REGISTRATION_CONFIRMATION_KIND } from "@/lib/notifications/kinds";

const base: EventRegistrationConfirmation = {
  orgName: "Chatter Snow",
  registrantName: "Jo Rivera",
  eventName: "Pride Ride Day",
  // 6pm in Denver, which is the whole point of the zone assertions below.
  startsAt: "2026-03-15T00:00:00.000Z",
  endsAt: null,
  timeZone: "America/Denver",
  location: "Hunter Mountain",
  partySize: 1,
  eventId: "abc123",
  siteUrl: "https://chattersnow.example",
};

describe("renderEventRegistrationConfirmationEmail", () => {
  test("names the event in the subject and the details in both parts", () => {
    const { subject, text, html } =
      renderEventRegistrationConfirmationEmail(base);

    expect(subject).toBe("You're registered for Pride Ride Day");
    for (const part of [text, html]) {
      expect(part).toContain("Jo Rivera");
      expect(part).toContain("Pride Ride Day");
      expect(part).toContain("Hunter Mountain");
      expect(part).toContain("Chatter Snow");
      expect(part).toContain("https://chattersnow.example/events/e/abc123");
    }
  });

  test("reads the start in the event's own zone, with the zone named", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail(base);

    // Asserted piece by piece rather than as one literal: Intl's date/time
    // separator is an ICU detail, not ours ("Mar 14, 2026 at 6:00 PM" on macOS,
    // "Mar 14, 2026, 6:00 PM" on the Linux CI runner), and pinning it makes
    // this test fail on whichever machine it was not written on.
    for (const part of [text, html]) {
      expect(part).toContain("Mar 14, 2026");
      expect(part).toContain("6:00 PM MDT");
    }
  });

  test("labels the event's zone, not the machine's", () => {
    const { text } = renderEventRegistrationConfirmationEmail({
      ...base,
      timeZone: "Pacific/Honolulu",
    });
    expect(text).toContain("2:00 PM HST");
  });

  test("falls back to the rendering zone for an unusable timezone", () => {
    const { text } = renderEventRegistrationConfirmationEmail({
      ...base,
      timeZone: "Not/AZone",
    });
    // formatDateTimeInZone() drops the zone and formats in the process's own,
    // which on a server is UTC -- so the instant is right and the day may read
    // as the next one. Still labelled, so a reader is not left guessing, and
    // still not an exception thrown out of an after() callback. The literal is
    // safe because `bun test` pins the process zone to UTC regardless of the
    // machine's -- the only assertion in this file that depends on that.
    expect(text).toContain("12:00 AM UTC");
    expect(text).not.toContain("Invalid Date");
  });

  test("renders both ends of an event that has one", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      endsAt: "2026-03-15T03:00:00.000Z",
    });
    for (const part of [text, html]) {
      expect(part).toContain("6:00 PM MDT");
      expect(part).toContain("9:00 PM MDT");
    }
  });

  test("says nothing about an end time when the event has none", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail(base);
    for (const part of [text, html]) {
      expect(part).not.toContain(" – ");
    }
  });

  test("leaves out the place when the event has none", () => {
    for (const location of [null, "   "]) {
      const { text, html } = renderEventRegistrationConfirmationEmail({
        ...base,
        location,
      });
      for (const part of [text, html]) {
        expect(part).not.toContain("Where");
      }
    }
  });

  test("counts a party of one as just the registrant", () => {
    const { text } = renderEventRegistrationConfirmationEmail(base);
    expect(text).toContain("Party size: just you");
  });

  test("counts a larger party as a total, the registrant included", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      partySize: 3,
    });
    // party_size is the headcount register_for_event() checks against capacity,
    // so "you plus 3" would be one person too many.
    for (const part of [text, html]) {
      expect(part).toContain("3 people, including you");
    }
  });

  test("echoes the registration choices back, in order (#1407)", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      partySize: 3,
      options: [
        { label: "I need a ticket", quantity: 2 },
        { label: "I need a ticket & gear", quantity: 1 },
      ],
    });
    expect(text).toContain(
      "Your choices: 2 × I need a ticket, 1 × I need a ticket & gear",
    );
    // Escaped in the HTML part like every other value.
    expect(html).toContain("1 × I need a ticket &amp; gear");
  });

  test("an event with no question renders no choices row", () => {
    const { text } = renderEventRegistrationConfirmationEmail(base);
    expect(text).not.toContain("Your choices");
  });

  test("carries the event's shared code and its PIN (#1589)", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      sharedCode: { code: "GROUP<50>", pin: "7731" },
    });
    expect(text).toContain("  Discount code: GROUP<50> · PIN 7731");
    expect(html).toContain(
      "<strong>Discount code:</strong> GROUP&lt;50&gt; · PIN 7731",
    );
  });

  test("says how the organization will reach them (#1647)", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      contact: "Text message · 555-0142",
    });
    expect(text).toContain("  How we'll reach you: Text message · 555-0142");
    expect(html).toContain(
      "<strong>How we&#39;ll reach you:</strong> Text message · 555-0142",
    );
  });

  test("a registration nobody asked renders exactly as before (#1647)", () => {
    const before = renderEventRegistrationConfirmationEmail(base);
    const after = renderEventRegistrationConfirmationEmail({
      ...base,
      contact: null,
    });
    expect(after.text).toBe(before.text);
    expect(after.html).toBe(before.html);
  });

  test("a shared code with no PIN is the code alone (#1589)", () => {
    const { text } = renderEventRegistrationConfirmationEmail({
      ...base,
      sharedCode: { code: "GROUP50", pin: null },
    });
    expect(text).toContain("  Discount code: GROUP50\n");
    expect(text).not.toContain("PIN");
  });

  test("an event with no shared code renders exactly as before (#1589)", () => {
    const before = renderEventRegistrationConfirmationEmail(base);
    for (const sharedCode of [undefined, null]) {
      const after = renderEventRegistrationConfirmationEmail({
        ...base,
        sharedCode,
      });
      expect(after.text).toBe(before.text);
      expect(after.html).toBe(before.html);
      expect(after.text).not.toContain("Discount code");
    }
  });

  test("lists the registration answers in their own section, in order (#1501)", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      answers: [
        { prompt: "Getting there", answer: "Need a ride" },
        { prompt: "Leaving from", answer: "Burlington <VT>" },
        { prompt: "OK to share my contact details", answer: "Yes" },
      ],
    });
    expect(text).toContain(
      [
        "Your answers:",
        "  Getting there: Need a ride",
        "  Leaving from: Burlington <VT>",
        "  OK to share my contact details: Yes",
      ].join("\n"),
    );
    // After the details, before the link to the event.
    expect(text.indexOf("Party size")).toBeLessThan(
      text.indexOf("Your answers:"),
    );
    expect(text.indexOf("Your answers:")).toBeLessThan(
      text.indexOf("Event details:"),
    );
    expect(html).toContain("<strong>Your answers</strong>");
    // The tenant's prompts and the registrant's own text are escaped.
    expect(html).toContain("Burlington &lt;VT&gt;");
    expect(html.indexOf("Getting there")).toBeLessThan(
      html.indexOf("Leaving from"),
    );
  });

  test("an event with no questions renders no answers section", () => {
    for (const answers of [undefined, []]) {
      const { text, html } = renderEventRegistrationConfirmationEmail({
        ...base,
        answers,
      });
      expect(text).not.toContain("Your answers");
      expect(html).not.toContain("Your answers");
    }
  });

  test("adds the event's note under the details, escaped, in both parts", () => {
    const note = "Use code SNOW&10 at checkout.\nBring <gloves>.";
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      note,
    });
    expect(text).toContain(`${note}\n\nEvent details:`);
    expect(text.indexOf("Party size")).toBeLessThan(text.indexOf(note));
    expect(html).toContain(
      "Use code SNOW&amp;10 at checkout.\nBring &lt;gloves&gt;.",
    );
    expect(html).toContain("white-space: pre-line;");
    expect(html.indexOf("SNOW&amp;10")).toBeLessThan(
      html.indexOf("See the event page"),
    );
  });

  test("an event with no note renders nothing in its place", () => {
    const plain = renderEventRegistrationConfirmationEmail(base);
    for (const note of [undefined, null, "", "   "]) {
      const { text, html } = renderEventRegistrationConfirmationEmail({
        ...base,
        note,
      });
      expect(text).toBe(plain.text);
      expect(html).toBe(plain.html);
    }
  });

  test("greets someone who gave no name without a dangling space", () => {
    const { text } = renderEventRegistrationConfirmationEmail({
      ...base,
      registrantName: "",
    });
    expect(text).toStartWith("Hi,\n");
  });

  test("carries back neither the phone number nor the notes", () => {
    // There are no such fields on the payload, which is the real guarantee;
    // this is the reminder of why, for anyone about to add one.
    expect(Object.keys(base)).not.toContain("phone");
    expect(Object.keys(base)).not.toContain("notes");
  });

  test("does not double the slash on an origin that has a trailing one", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      siteUrl: "https://chattersnow.example/",
    });
    for (const part of [text, html]) {
      expect(part).toContain("https://chattersnow.example/events/e/abc123");
      expect(part).not.toContain("//events");
    }
  });

  test("escapes what came off the public form and out of the portal", () => {
    const { html } = renderEventRegistrationConfirmationEmail({
      ...base,
      registrantName: "<script>alert(1)</script>",
      location: "<img onerror=alert(1)>",
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  test("attaches the event as a calendar file naming the event", () => {
    const { attachments } = renderEventRegistrationConfirmationEmail(base);

    expect(attachments).toHaveLength(1);
    const [file] = attachments!;
    expect(file.filename).toBe("event.ics");
    expect(file.contentType).toBe(
      "text/calendar; charset=utf-8; method=PUBLISH",
    );
    expect(file.content).toContain("SUMMARY:Pride Ride Day");
    expect(file.content).toContain("DTSTART:20260315T000000Z");
    // Stable and keyed on the event, so a later reminder updates the entry
    // rather than adding a second copy of the same day.
    expect(file.content).toContain("UID:event-abc123@chattersnow.example");
  });

  test("keeps the calendar uid stable when the origin is unusable", () => {
    const { attachments } = renderEventRegistrationConfirmationEmail({
      ...base,
      siteUrl: "not-a-url",
    });
    expect(attachments![0].content).toContain("UID:event-abc123@");
  });
});

describe("the tenant's own copy (#1234)", () => {
  const definition = requireAutoReplyDefinition(
    EVENT_REGISTRATION_CONFIRMATION_KIND,
  );
  const defaults = autoReplyDefaults(definition);

  test("a rewritten slot changes both parts, and only that slot", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail(base, {
      ...defaults,
      intro: "We saved you a spot at {{event_name}}. Here's what to expect:",
    });

    for (const part of [text, html]) {
      expect(part).toContain("We saved you a spot at Pride Ride Day.");
      expect(part).not.toContain("Here are the details:");
      // Every other slot still ours.
      expect(part).toContain("Hi Jo Rivera,");
      expect(part).toContain("free up your spot");
      expect(part).toContain("— Chatter Snow");
    }
  });

  test("the facts, the link and the attachment survive any copy", () => {
    const blanked = Object.fromEntries(
      Object.keys(defaults).map((key) => [key, ""]),
    ) as typeof defaults;
    const { text, html, attachments } =
      renderEventRegistrationConfirmationEmail(base, blanked);

    for (const part of [text, html]) {
      expect(part).toContain("Pride Ride Day");
      expect(part).toContain("Hunter Mountain");
      expect(part).toContain("https://chattersnow.example/events/e/abc123");
    }
    expect(attachments).toHaveLength(1);
    // A blanked slot leaves nothing behind -- no empty paragraph where a
    // sentence used to be.
    expect(html).not.toContain('<p style="margin: 0 0 8px;"></p>');
    expect(text).not.toContain("\n\n\n");
  });

  test("escapes markup and ampersands once, in the HTML part only", () => {
    const { subject, text, html } = renderEventRegistrationConfirmationEmail(
      {
        ...base,
        orgName: "Ben & Jerry's",
        registrantName: "<script>alert(1)</script>",
        eventName: "Rock & <b>Roll</b> Day",
      },
      {
        ...defaults,
        intro: "Tea & <script>alert(2)</script> at {{event_name}}.",
      },
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("Tea &amp; &lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).toContain("Rock &amp; &lt;b&gt;Roll&lt;/b&gt; Day");
    expect(html).toContain("Ben &amp; Jerry&#39;s");
    // Escaped once: a reader must never be shown "&amp;" where somebody typed
    // "&", which is what escaping before substitution would produce.
    expect(html).not.toContain("&amp;amp;");
    expect(html).not.toContain("&amp;lt;");

    // The text part and the subject are never escaped.
    expect(text).toContain(
      "Tea & <script>alert(2)</script> at Rock & <b>Roll</b> Day.",
    );
    expect(text).toContain("<script>alert(1)</script>");
    expect(subject).toBe("You're registered for Rock & <b>Roll</b> Day");
  });

  test("keeps a tenant's line breaks in a paragraph slot", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail(base, {
      ...defaults,
      closing: "Bring water.\nBring layers.",
    });
    expect(text).toContain("Bring water.\nBring layers.");
    expect(html).toContain("white-space: pre-line;");
  });
});

/**
 * One end of the threading, pinned where the whole chain is visible: a tenant's
 * branding reaches the shell of a real receipt, and the text part is untouched
 * by it. The shell's own rules are pinned in email-shell.test.ts.
 */
describe("the tenant's shell (#1238)", () => {
  const branded: EventRegistrationConfirmation = {
    ...base,
    branding: {
      logoUrl: "/chatter-logo-transparent.png",
      primary: "#0f766e",
      primaryDeep: "#134e4a",
    },
  };

  test("puts the tenant's logo, resolved against its own origin, at the top", () => {
    const { html } = renderEventRegistrationConfirmationEmail(branded);
    expect(html).toContain(
      'src="https://chattersnow.example/chatter-logo-transparent.png"',
    );
    expect(html).toContain('alt="Chatter Snow"');
  });

  test("links in the tenant's accent rather than the platform's purple", () => {
    const { html } = renderEventRegistrationConfirmationEmail(branded);
    expect(html).toContain("color: #0f766e");
    expect(html).not.toContain("#4c1d95");
  });

  test("leaves the plain-text part byte-identical to the unbranded one", () => {
    expect(renderEventRegistrationConfirmationEmail(branded).text).toBe(
      renderEventRegistrationConfirmationEmail(base).text,
    );
  });

  test("a tenant that has set nothing still gets its name, and no broken image", () => {
    const { html } = renderEventRegistrationConfirmationEmail(base);
    expect(html).not.toContain("<img");
    expect(html).toContain("Chatter Snow");
  });

  test("carries the registrant's own answers link where there is one (#1591)", () => {
    const url = "https://chattersnow.example/events/e/abc123/answers?t=tok";
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      answersLink: { url, expiresAt: "2026-03-16T00:00:00.000Z" },
    });

    expect(text).toContain(`Change your answers: ${url}`);
    expect(html).toContain(
      `href="https://chattersnow.example/events/e/abc123/answers?t=tok"`,
    );
    for (const part of [text, html]) {
      expect(part).toContain("Change your answers");
      // Until when, in the event's own zone.
      expect(part).toContain("Mar 15, 2026");
      expect(part).toContain("MDT");
    }
  });

  test("renders no answers link without one", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail(base);
    expect(text).not.toContain("Change your answers");
    expect(html).not.toContain("Change your answers");
  });

  test("tells a carpool event's registrant how costs are split (#1650)", () => {
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      carpoolNotice: ["Costs are split in the car & settled with the driver."],
    });
    expect(text).toContain(
      "Carpool costs:\nCosts are split in the car & settled with the driver.",
    );
    expect(html).toContain("<strong>Carpool costs</strong>");
    expect(html).toContain("split in the car &amp; settled");
    // Notice, never a request to accept anything.
    expect(text).not.toMatch(/agree|consent/i);
  });

  test("says nothing about carpools on any other event (#1650)", () => {
    for (const carpoolNotice of [undefined, [], ["  "]]) {
      const { text, html } = renderEventRegistrationConfirmationEmail({
        ...base,
        carpoolNotice,
      });
      expect(text).not.toContain("Carpool");
      expect(html).not.toContain("Carpool");
    }
  });

  test("carries the partner ride and how to pay for it (#2004)", () => {
    const ride = {
      orgName: "Example Nonprofit",
      notice: ["Not confirmed until paid."],
      besideCarpool: true,
      timeZone: "America/New_York",
      booking: {
        status: "requested" as const,
        companyName: "Snow & Bus Co",
        pickupDetails: "Union Square, 6 AM",
        returnDetails: null,
        stops: [],
        waiverSource: "company" as const,
        minorsAllowed: false,
        deadlinePassed: false,
        started: false,
        seats: 2,
        amount: 90,
        paymentDeadline: "2027-01-10T17:00:00Z",
        referenceCode: "RIDE-ABC234",
        paymentMethod: {
          key: "venmo",
          label: "Venmo",
          handle: "@org-pays",
          instructions: "Friends and family, please.",
        },
        riders: [
          {
            name: "Ana",
            email: null,
            phone: null,
            stop: null,
            waiverCompleted: false,
          },
          {
            name: "Ben",
            email: null,
            phone: null,
            stop: null,
            waiverCompleted: false,
          },
        ],
        waiverUrl: null,
        waiverInstructions: null,
      },
    };
    const answersLink = {
      url: "https://x.example/a?t=1",
      expiresAt: "2027-01-12T17:00:00Z",
    };
    const { text, html } = renderEventRegistrationConfirmationEmail({
      ...base,
      ride,
      answersLink,
    });
    for (const part of [
      "$90.00",
      "Venmo: @org-pays",
      "RIDE-ABC234",
      "Friends and family, please.",
      "Not confirmed until paid.",
      RIDE_SEPARATE_FROM_CARPOOL,
    ]) {
      expect(text).toContain(part);
    }
    expect(text).toMatch(/Pay by: Jan 10, 2027.*12:00 PM EST/);
    expect(html).toContain("Snow &amp; Bus Co");
    expect(text).toContain(`${RIDE_LINK_LABEL}: ${answersLink.url}`);

    // Confirmed, a resend asks for no money and still leaves the waiver out.
    const confirmed = renderEventRegistrationConfirmationEmail({
      ...base,
      ride: {
        ...ride,
        booking: {
          ...ride.booking,
          status: "confirmed",
          waiverUrl: "https://bus.example/waiver",
        },
      },
    });
    expect(confirmed.text).toContain("your seats are confirmed");
    expect(confirmed.text).not.toContain("Amount due");
    expect(confirmed.text).not.toContain("bus.example");
  });
});
