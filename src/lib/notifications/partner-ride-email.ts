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
 * The section never carries the company's waiver link, even for a confirmed
 * booking: that is renderRideConfirmedEmail()'s, once (#2005).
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
  /**
   * Absolute: the answers link they asked from, or their page on `/my`. Null
   * for seats staff added (#2005), whose registrant may have neither.
   */
  url: string | null;
  siteUrl: string;
  branding?: EmailBranding;
}): RenderedEmail {
  const { section } = message;
  const branding = message.branding ?? EMPTY_EMAIL_BRANDING;
  const palette = emailPalette(branding);
  const firstName = message.firstName.trim();
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const eventName = message.eventName.trim() || "the event";
  const { url } = message;
  const intro = `We got your ride request for ${eventName}. Here's how to pay for it.`;
  const linkNote = "The link is just for you, so please don't forward it.";
  const signoff = `— ${section.orgName}`;

  return {
    subject: `Pay for your ride to ${eventName}`,
    text: joinTextBlocks([
      greeting,
      intro,
      rideSectionText(section),
      url ? `${RIDE_LINK_LABEL}: ${url}\n${linkNote}` : "",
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
        ...(url
          ? [
              `  <p style="margin: 0 0 4px;"><a href="${escapeHtml(url)}" style="color: ${palette.link}; font-weight: 600; text-decoration: underline;">${escapeHtml(RIDE_LINK_LABEL)}</a></p>`,
              `  <p style="color: ${palette.muted}; font-size: 14px; margin: 0 0 20px;">${escapeHtml(linkNote)}</p>`,
            ]
          : []),
        `  <p style="color: ${palette.muted}; margin: 12px 0 0;">${escapeHtml(signoff)}</p>`,
      ]),
    }),
  };
}

/**
 * The payment is confirmed: the ride, then the company's waiver link and
 * instructions (#2005). The only email that carries them. `section.booking`
 * must be a confirmed one, which is the only kind `ride_booking_card()` gives
 * a waiver to. A ride with neither saved says nothing about a waiver.
 */
export function renderRideConfirmedEmail(message: {
  firstName: string;
  eventName: string;
  section: RideEmailSection;
  siteUrl: string;
  branding?: EmailBranding;
}): RenderedEmail {
  const { section } = message;
  const { booking } = section;
  const branding = message.branding ?? EMPTY_EMAIL_BRANDING;
  const palette = emailPalette(branding);
  const firstName = message.firstName.trim();
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const eventName = message.eventName.trim() || "the event";
  const intro = `Your ride to ${eventName} is confirmed.`;
  const signoff = `— ${section.orgName}`;
  const { waiverUrl, waiverInstructions } = booking;
  const hasWaiver = Boolean(waiverUrl || waiverInstructions);
  const waiverHeading = "Next: the ride company's waiver";
  const waiverIntro = `Each rider needs to complete a waiver with ${booking.companyName} before the ride.`;

  return {
    subject: hasWaiver
      ? `Your ride to ${eventName} is confirmed: complete the waiver`
      : `Your ride to ${eventName} is confirmed`,
    text: joinTextBlocks([
      greeting,
      intro,
      hasWaiver ? `${waiverHeading}\n${waiverIntro}` : "",
      waiverInstructions ?? "",
      waiverUrl ? `Open the waiver: ${waiverUrl}` : "",
      rideSectionText(section),
      signoff,
    ]),
    html: renderEmailShell({
      orgName: section.orgName,
      siteUrl: message.siteUrl,
      branding,
      bodyHtml: joinHtmlLines([
        `  <p style="margin: 0 0 16px;">${escapeHtml(greeting)}</p>`,
        `  <p style="margin: 0 0 16px;">${escapeHtml(intro)}</p>`,
        ...(hasWaiver
          ? [
              `  <p style="margin: 0 0 8px;"><strong>${escapeHtml(waiverHeading)}</strong></p>`,
              copyParagraphHtml(waiverIntro, "margin: 0 0 12px;"),
            ]
          : []),
        ...(waiverInstructions
          ? [copyParagraphHtml(waiverInstructions, "margin: 0 0 12px;")]
          : []),
        ...(waiverUrl
          ? [
              `  <p style="margin: 0 0 20px;"><a href="${escapeHtml(waiverUrl)}" style="color: ${palette.link}; font-weight: 600; text-decoration: underline;">Open the waiver</a></p>`,
            ]
          : []),
        rideSectionHtml(section),
        `  <p style="color: ${palette.muted}; margin: 12px 0 0;">${escapeHtml(signoff)}</p>`,
      ]),
    }),
  };
}
