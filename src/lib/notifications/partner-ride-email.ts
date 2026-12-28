import {
  copyParagraphHtml,
  escapeHtml,
  joinHtmlLines,
  joinTextBlocks,
} from "@/lib/notifications/auto-reply-email";
import {
  emailPalette,
  EMPTY_EMAIL_BRANDING,
  renderEmailShell,
  type EmailBranding,
} from "@/lib/notifications/email-shell";
import type { RenderedEmail } from "@/lib/notifications/rendered-email";
import {
  RIDE_CARD_HEADING,
  RIDE_SEPARATE_FROM_CARPOOL,
  rideBookingLines,
  ridePaymentLines,
  rideStatusText,
  type RideBooking,
} from "@/lib/partner-ride-request";

/**
 * A registrant's partner ride by email (#2004): the "Your ride" section of the
 * registration confirmation, and the email for seats asked for later. The same
 * lines as the card, from the same functions.
 *
 * Never the company's waiver link, even for a confirmed booking: sending that
 * is its own email (#2005).
 */
export type RideEmailSection = {
  booking: RideBooking;
  orgName: string;
  /** `events.partner_ride_notice`. */
  notice: readonly string[];
  /** Whether the carpool cost notice is in the same email. */
  besideCarpool: boolean;
  /** events.timezone (#1057). */
  timeZone: string;
};

/** The link's words, wherever the page behind it has the ride card. */
export const RIDE_LINK_LABEL = "See your ride and tell us you've paid";

function sectionParts(section: RideEmailSection) {
  const { booking } = section;
  const owed =
    booking.status === "requested" || booking.status === "payment_reported";
  return {
    status: rideStatusText(booking.status, section.orgName),
    lines: [
      ...rideBookingLines(booking),
      ...(owed
        ? ridePaymentLines({
            amount: booking.amount,
            method: booking.paymentMethod,
            referenceCode: booking.referenceCode,
            deadline: booking.paymentDeadline,
            timeZone: section.timeZone,
          })
        : []),
    ],
    paragraphs: owed
      ? [
          booking.paymentMethod.instructions,
          "Put the reference code in your payment's note so we can match it to you.",
          ...section.notice,
          section.besideCarpool ? RIDE_SEPARATE_FROM_CARPOOL : "",
        ].filter((paragraph) => paragraph.trim())
      : [],
  };
}

export function rideSectionText(section: RideEmailSection | null): string {
  if (!section) return "";
  const { status, lines, paragraphs } = sectionParts(section);
  return [
    `${RIDE_CARD_HEADING}:`,
    status,
    ...lines.map(({ label, value }) => `  ${label}: ${value}`),
    ...paragraphs,
  ].join("\n");
}

export function rideSectionHtml(section: RideEmailSection | null): string {
  if (!section) return "";
  const { status, lines, paragraphs } = sectionParts(section);
  return joinHtmlLines([
    `  <p style="margin: 0 0 8px;"><strong>${escapeHtml(RIDE_CARD_HEADING)}</strong></p>`,
    copyParagraphHtml(status, "margin: 0 0 8px;"),
    `  <ul style="margin: 0 0 12px; padding-left: 20px;">`,
    ...lines.map(
      ({ label, value }) =>
        `      <li style="margin: 0 0 4px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value).replace(/\n/g, "<br />")}</li>`,
    ),
    `  </ul>`,
    ...paragraphs.map((paragraph) =>
      copyParagraphHtml(paragraph, "margin: 0 0 12px;"),
    ),
  ]);
}

export function renderRideRequestEmail(message: {
  /** Blank is allowed and degrades the greeting. */
  firstName: string;
  eventName: string;
  section: RideEmailSection;
  /** Absolute: the answers link they asked from, or their page on `/my`. */
  url: string;
  siteUrl: string;
  branding?: EmailBranding;
}): RenderedEmail {
  const { section } = message;
  const branding = message.branding ?? EMPTY_EMAIL_BRANDING;
  const palette = emailPalette(branding);
  const firstName = message.firstName.trim();
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const eventName = message.eventName.trim() || "the event";
  const intro = `We got your ride request for ${eventName}. Here's how to pay for it.`;
  const linkNote = "The link is just for you, so please don't forward it.";
  const signoff = `— ${section.orgName}`;

  return {
    subject: `Pay for your ride to ${eventName}`,
    text: joinTextBlocks([
      greeting,
      intro,
      rideSectionText(section),
      `${RIDE_LINK_LABEL}: ${message.url}\n${linkNote}`,
      signoff,
    ]),
    html: renderEmailShell({
      orgName: section.orgName,
      siteUrl: message.siteUrl,
      branding,
      bodyHtml: joinHtmlLines([
        `  <p style="margin: 0 0 16px;">${escapeHtml(greeting)}</p>`,
        `  <p style="margin: 0 0 16px;">${escapeHtml(intro)}</p>`,
        rideSectionHtml(section),
        `  <p style="margin: 0 0 4px;"><a href="${escapeHtml(message.url)}" style="color: ${palette.link}; font-weight: 600; text-decoration: underline;">${escapeHtml(RIDE_LINK_LABEL)}</a></p>`,
        `  <p style="color: ${palette.muted}; font-size: 14px; margin: 0 0 20px;">${escapeHtml(linkNote)}</p>`,
        `  <p style="color: ${palette.muted}; margin: 12px 0 0;">${escapeHtml(signoff)}</p>`,
      ]),
    }),
  };
}
