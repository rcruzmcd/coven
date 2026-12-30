/**
 * Staff's partner ride reminders (#2007): which bookings each one reaches, and
 * the words it opens with. Shared by the dialog that counts and previews the
 * send and the action that resolves it for real, so the two agree.
 * `claim_ride_reminders()` checks the same rules again under a lock.
 */
import { MAX_ANNOUNCEMENT_RECIPIENTS } from "@/lib/event-announcements";
import type { RideWaiverSource } from "@/lib/ride-waiver";
import {
  waiversOutstanding,
  type EventRide,
  type StaffRideBooking,
} from "@/lib/partner-ride-bookings";

/** The announcement cap, for its reason: one email allowance for everybody. */
export const MAX_RIDE_REMINDER_RECIPIENTS = MAX_ANNOUNCEMENT_RECIPIENTS;

export const RECENTLY_REMINDED_MS = 24 * 60 * 60 * 1000;

export const RIDE_REMINDER_GROUPS = [
  {
    key: "payment",
    label: "Payment due",
    description: "Asked for seats and hasn't said they've paid.",
    matches: (booking: StaffRideBooking) => booking.status === "requested",
  },
  {
    key: "waiver",
    label: "Waiver outstanding",
    description: "Payment confirmed, but a rider's waiver isn't done.",
    matches: (booking: StaffRideBooking) => waiversOutstanding(booking) > 0,
  },
] as const;

export type RideReminderGroup = (typeof RIDE_REMINDER_GROUPS)[number]["key"];

export function isRideReminderGroup(
  value: unknown,
): value is RideReminderGroup {
  return RIDE_REMINDER_GROUPS.some((group) => group.key === value);
}

export type ResolvedRideReminders = {
  /** Who this send emails, oldest request first, capped. */
  recipients: StaffRideBooking[];
  overCap: number;
  withoutAddress: number;
  /** Reminded in the last 24 hours, about either thing, and left out. */
  recentlyReminded: number;
};

export function resolveRideReminders(
  bookings: readonly StaffRideBooking[],
  group: RideReminderGroup,
  options: { includeRecent: boolean; now?: number },
): ResolvedRideReminders {
  const now = options.now ?? Date.now();
  const matches = RIDE_REMINDER_GROUPS.find(
    (row) => row.key === group,
  )!.matches;
  const resolved: ResolvedRideReminders = {
    recipients: [],
    overCap: 0,
    withoutAddress: 0,
    recentlyReminded: 0,
  };
  for (const booking of bookings) {
    if (!matches(booking)) continue;
    if (!booking.hasEmail) {
      resolved.withoutAddress += 1;
    } else if (
      !options.includeRecent &&
      booking.lastRemindedAt !== null &&
      now - Date.parse(booking.lastRemindedAt) < RECENTLY_REMINDED_MS
    ) {
      resolved.recentlyReminded += 1;
    } else if (resolved.recipients.length >= MAX_RIDE_REMINDER_RECIPIENTS) {
      resolved.overCap += 1;
    } else {
      resolved.recipients.push(booking);
    }
  }
  return resolved;
}

/** The sentence the dialog shows before the send. */
export function describeRideReminders(resolved: ResolvedRideReminders): string {
  const count = resolved.recipients.length;
  const head =
    count === 0
      ? "This will email nobody"
      : `This will email ${count} ${count === 1 ? "registrant" : "registrants"}`;
  const { overCap, recentlyReminded, withoutAddress } = resolved;
  const notes = [
    ...(overCap > 0
      ? [
          `${overCap} more can be reminded in another send, since one reaches at most ${MAX_RIDE_REMINDER_RECIPIENTS}`,
        ]
      : []),
    ...(recentlyReminded > 0
      ? [
          `${recentlyReminded} ${recentlyReminded === 1 ? "was" : "were"} reminded in the last 24 hours`,
        ]
      : []),
    ...(withoutAddress > 0
      ? [
          `${withoutAddress} ${withoutAddress === 1 ? "has" : "have"} no email address`,
        ]
      : []),
  ];
  return `${[head, ...notes].join("; ")}.`;
}

/** Why a group can't be reminded at all, or null while it can. */
export function rideReminderBlocked(
  ride: Pick<NonNullable<EventRide>, "hasWaiver" | "waiverSource">,
  group: RideReminderGroup,
): string | null {
  if (group !== "waiver") return null;
  if (ride.waiverSource === "none") return RIDE_REMINDER_ERRORS.NOT_NEEDED;
  if (ride.hasWaiver) return null;
  return ride.waiverSource === "organization"
    ? RIDE_REMINDER_ERRORS.NO_OWN_WAIVER
    : RIDE_REMINDER_ERRORS.NO_WAIVER;
}

export function rideReminderSubject(
  group: RideReminderGroup,
  eventName: string,
): string {
  const name = eventName.trim() || "the event";
  return group === "payment"
    ? `Reminder: pay for your ride to ${name}`
    : `Reminder: complete the waiver for your ride to ${name}`;
}

export function rideReminderIntro(
  group: RideReminderGroup,
  eventName: string,
  companyName: string,
  source: RideWaiverSource,
): string {
  const name = eventName.trim() || "the event";
  if (group === "waiver" && source === "organization") {
    return `Your ride to ${name} is paid for, but not every rider has accepted our waiver yet. Each of them needs to before the ride, so we've just emailed them a new link.`;
  }
  return group === "payment"
    ? `We don't have your payment for the ride to ${name} yet. If you've already paid, use the link below to tell us and we'll check.`
    : `Your ride to ${name} is paid for, but we don't have every rider's waiver marked done yet. Each rider needs to complete one with ${companyName} before the ride. If you've already done it, let us know.`;
}

export const RIDE_REMINDER_ERRORS = {
  NO_RECIPIENTS:
    "There's nobody in this group to remind right now, so nothing was sent.",
  NO_WAIVER:
    "Add the company's waiver link or instructions in the ride's settings first.",
  NO_OWN_WAIVER:
    "Publish your participant waiver under Website, Legal documents, first.",
  NOT_NEEDED: "This ride doesn't need a waiver.",
  EVENT_OVER:
    "This event is over or cancelled, so ride reminders can't be sent.",
  FAILED: "The reminders could not be sent. Please try again.",
} as const;
