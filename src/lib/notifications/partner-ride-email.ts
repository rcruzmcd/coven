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
import { rideWaiverAfterDetails, rideWaiverNotice } from "@/lib/ride-waiver";
import type { RenderedEmail } from "@/lib/notifications/rendered-email";
import {
  rideReminderIntro,
  rideReminderSubject,
  type RideReminderGroup,
} from "@/lib/ride-reminders";
import {
  RIDE_CARD_HEADING,
  RIDE_SEPARATE_FROM_CARPOOL,
  rideBookingLines,
  RIDE_PAYMENT_NOTE,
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
 * booking: that is for renderRideConfirmedEmail() (#2005) and the waiver
 * reminder (#2007).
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
/** The same link once there is no payment left to report. */
export const RIDE_CONFIRMED_LINK_LABEL = "See your ride";
/** The same link when riders' details are what is missing. */
export const RIDE_DETAILS_LINK_LABEL = "Add your riders' details";

export function rideLinkLabel(booking: Pick<RideBooking, "status">): string {
  return booking.status === "requested"
    ? RIDE_LINK_LABEL
    : RIDE_CONFIRMED_LINK_LABEL;
}

function sectionParts(section: RideEmailSection) {
  const { booking } = section;
  const owed =
    booking.status === "requested" || booking.status === "payment_reported";
  return {
    status: rideStatusText(booking.status, section.orgName),
    lines: [
      ...rideBookingLines(booking, section.timeZone),
      ...(owed
        ? ridePaymentLines({
            amount: booking.amount,
            method: booking.paymentMethod,
            deadline: booking.paymentDeadline,
            timeZone: section.timeZone,
          })
        : []),
    ],
    paragraphs: owed
      ? [
          booking.paymentMethod.instructions,
          RIDE_PAYMENT_NOTE,
          ...section.notice,
          rideWaiverNotice(booking.waiverSource, booking.companyName) ?? "",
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

/** Riders a waiver is still needed from: names, else a count, or "" for none. */
function ridersOwingWaiver(booking: RideBooking): string {
  const owing = booking.riders.filter((rider) => !rider.waiverCompleted);
  if (owing.length === 0) return "";
  const names = owing.flatMap((rider) => (rider.name ? [rider.name] : []));
  return names.length === owing.length
    ? names.join(", ")
    : `${owing.length} ${owing.length === 1 ? "rider" : "riders"}`;
}

/**
 * What the event reminder adds under a confirmed ride (#2007), or "" when
 * nothing is missing. It names who, not the waiver link: that stays behind the
 * registration link. An unpaid ride's section already says what is owed.
 */
export function rideWaiverMissingText(booking: RideBooking): string {
  if (booking.status !== "confirmed" || booking.waiverSource === "none") {
    return "";
  }
  const owing = ridersOwingWaiver(booking);
  if (booking.waiverSource === "organization") {
    return owing
      ? `Still needed: our waiver, accepted by ${owing}. Each of them has a link by email.`
      : "";
  }
  if (!booking.waiverUrl && !booking.waiverInstructions) return "";
  return owing
    ? `Still needed: ${booking.companyName}'s waiver for ${owing}. Your registration has the details.`
    : "";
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
 * The company's waiver link and instructions, as text and HTML blocks: nothing
 * where the booking carries neither. `ride_booking_card()` gives them only to a
 * confirmed one.
 */
function waiverBlocks(
  { waiverUrl, waiverInstructions }: RideBooking,
  linkColor: string,
): { text: string[]; html: (string | null)[] } {
  return {
    text: [
      ...(waiverInstructions ? [waiverInstructions] : []),
      ...(waiverUrl ? [`Open the waiver: ${waiverUrl}`] : []),
    ],
    html: [
      ...(waiverInstructions
        ? [copyParagraphHtml(waiverInstructions, "margin: 0 0 12px;")]
        : []),
      ...(waiverUrl
        ? [
            `  <p style="margin: 0 0 20px;"><a href="${escapeHtml(waiverUrl)}" style="color: ${linkColor}; font-weight: 600; text-decoration: underline;">Open the waiver</a></p>`,
          ]
        : []),
    ],
  };
}

/**
 * Staff's reminder to somebody who hasn't paid, or whose riders still owe the
 * company its waiver (#2007), or whose riders' details are missing, with what
 * they need to do it. `section.booking` must be in the group.
 */
export function renderRideReminderEmail(message: {
  group: RideReminderGroup;
  firstName: string;
  eventName: string;
  section: RideEmailSection;
  /** Absolute, token included. Null where none could be issued. */
  url: string | null;
  siteUrl: string;
  branding?: EmailBranding;
}): RenderedEmail {
  const { group, section, url } = message;
  const { booking } = section;
  const branding = message.branding ?? EMPTY_EMAIL_BRANDING;
  const palette = emailPalette(branding);
  const firstName = message.firstName.trim();
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const intro = rideReminderIntro(
    group,
    message.eventName,
    booking.companyName,
    booking.waiverSource,
  );
  const owing =
    group === "waiver" ? `Still needed for: ${ridersOwingWaiver(booking)}` : "";
  // An unpaid ride's section says what waiver is coming.
  const waiverNext =
    group === "details" && booking.status === "confirmed"
      ? (rideWaiverAfterDetails(booking.waiverSource, booking.companyName) ??
        "")
      : "";
  const waiver = waiverBlocks(booking, palette.link);
  const linkLabel =
    group === "details" ? RIDE_DETAILS_LINK_LABEL : rideLinkLabel(booking);
  const linkNote =
    "The link is just for you, so please don't forward it. It replaces any earlier link we sent.";
  const signoff = `— ${section.orgName}`;

  return {
    subject: rideReminderSubject(group, message.eventName),
    text: joinTextBlocks([
      greeting,
      intro,
      owing,
      waiverNext,
      ...waiver.text,
      rideSectionText(section),
      url ? `${linkLabel}: ${url}\n${linkNote}` : "",
      signoff,
    ]),
    html: renderEmailShell({
      orgName: section.orgName,
      siteUrl: message.siteUrl,
      branding,
      bodyHtml: joinHtmlLines([
        `  <p style="margin: 0 0 16px;">${escapeHtml(greeting)}</p>`,
        `  <p style="margin: 0 0 16px;">${escapeHtml(intro)}</p>`,
        ...(owing ? [copyParagraphHtml(owing, "margin: 0 0 12px;")] : []),
        ...(waiverNext
          ? [copyParagraphHtml(waiverNext, "margin: 0 0 12px;")]
          : []),
        ...waiver.html,
        rideSectionHtml(section),
        ...(url
          ? [
              `  <p style="margin: 0 0 4px;"><a href="${escapeHtml(url)}" style="color: ${palette.link}; font-weight: 600; text-decoration: underline;">${escapeHtml(linkLabel)}</a></p>`,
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
 * instructions (#2005). `section.booking` must be a confirmed one. A ride with
 * neither saved says nothing about a waiver.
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
  const waiver = waiverBlocks(booking, palette.link);
  const own = booking.waiverSource === "organization";
  const owing = own ? ridersOwingWaiver(booking) : "";
  const hasWaiver = own ? owing !== "" : waiver.text.length > 0;
  const waiverHeading = own
    ? "Next: our waiver"
    : "Next: the ride company's waiver";
  const waiverIntro = own
    ? `Each rider needs to read and accept our waiver before the ride, through a link sent to their own email address. Still needed from: ${owing}.`
    : `Each rider needs to complete a waiver with ${booking.companyName} before the ride.`;

  return {
    subject: hasWaiver
      ? `Your ride to ${eventName} is confirmed: complete the waiver`
      : `Your ride to ${eventName} is confirmed`,
    text: joinTextBlocks([
      greeting,
      intro,
      hasWaiver ? `${waiverHeading}\n${waiverIntro}` : "",
      ...waiver.text,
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
        ...waiver.html,
        rideSectionHtml(section),
        `  <p style="color: ${palette.muted}; margin: 12px 0 0;">${escapeHtml(signoff)}</p>`,
      ]),
    }),
  };
}

/**
 * One rider's own link to the organization's waiver (#2015). It may reach a
 * parent or guardian, whose address a booking gives for a rider under 18, so
 * it speaks about the rider rather than to them.
 */
export function renderRideWaiverEmail(message: {
  riderName: string;
  eventName: string;
  companyName: string;
  orgName: string;
  minorsAllowed: boolean;
  /** Absolute, token included. */
  url: string;
  siteUrl: string;
  branding?: EmailBranding;
}): RenderedEmail {
  const { riderName, orgName, url } = message;
  const branding = message.branding ?? EMPTY_EMAIL_BRANDING;
  const palette = emailPalette(branding);
  const eventName = message.eventName.trim() || "the event";
  const intro = `${riderName}'s seat on the ${message.companyName} ride to ${eventName} is confirmed. ${orgName} needs each rider to read and accept its waiver before the trip.`;
  const guardian = message.minorsAllowed
    ? `If ${riderName} is under 18, a parent or legal guardian needs to accept it for them.`
    : "";
  const linkLabel = "Read and accept the waiver";
  const linkNote = `The link is only for ${riderName}, so please don't forward it. It replaces any earlier one we sent.`;
  const signoff = `— ${orgName}`;

  return {
    subject: `Waiver for ${riderName}'s ride to ${eventName}`,
    text: joinTextBlocks([
      "Hi,",
      intro,
      guardian,
      `${linkLabel}: ${url}\n${linkNote}`,
      signoff,
    ]),
    html: renderEmailShell({
      orgName,
      siteUrl: message.siteUrl,
      branding,
      bodyHtml: joinHtmlLines([
        `  <p style="margin: 0 0 16px;">Hi,</p>`,
        `  <p style="margin: 0 0 16px;">${escapeHtml(intro)}</p>`,
        ...(guardian
          ? [`  <p style="margin: 0 0 16px;">${escapeHtml(guardian)}</p>`]
          : []),
        `  <p style="margin: 0 0 4px;"><a href="${escapeHtml(url)}" style="color: ${palette.link}; font-weight: 600; text-decoration: underline;">${escapeHtml(linkLabel)}</a></p>`,
        `  <p style="color: ${palette.muted}; font-size: 14px; margin: 0 0 20px;">${escapeHtml(linkNote)}</p>`,
        `  <p style="color: ${palette.muted}; margin: 12px 0 0;">${escapeHtml(signoff)}</p>`,
      ]),
    }),
  };
}
