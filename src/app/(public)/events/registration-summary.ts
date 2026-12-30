import type { MinorContactValues } from "@/components/minor-accompaniment-fields";
import { ATTENDED_BEFORE_OPTIONS } from "@/lib/attended-before";
import {
  type MinimumAge,
  minimumAgeConfirmationLabel,
} from "@/lib/adults-only";
import { PARTY_INCLUDES_MINOR_OPTIONS } from "@/lib/minors";
import {
  formatRegistrationContact,
  REGISTRATION_CONTACT_HEADING,
  type ContactValues,
} from "@/lib/registration-contact";
import type {
  OptionCounts,
  RegistrationOptionsQuestion,
} from "@/lib/registration-options";
import {
  rideRequestFrom,
  seatsText,
  type RideDraft,
} from "@/lib/partner-ride-request";
import type { RegistrationSummaryRow } from "./registration-steps";

/**
 * The rows the review step (#1413) shows for answers both registration forms
 * share, so the two summaries read the same. An unanswered question is left
 * out rather than listed as blank: the summary is what they told us.
 */

function optionLabel(
  options: readonly { value: string; label: string }[],
  value: string,
): string | null {
  return options.find((option) => option.value === value)?.label ?? null;
}

/** "Have you been before?", or nothing when it was skipped. */
export function attendedBeforeRows(value: string): RegistrationSummaryRow[] {
  const label = optionLabel(ATTENDED_BEFORE_OPTIONS, value);
  return label ? [{ label: "Been before", value: label }] : [];
}

/**
 * The handle, or -- where the organization requires one and they have no
 * Instagram -- how they would like to be reached instead (#1647).
 */
export function contactSummaryRows(
  values: ContactValues,
  required: boolean,
): RegistrationSummaryRow[] {
  if (required && values.hasNoInstagram) {
    const value = formatRegistrationContact({
      has_no_instagram: true,
      preferred_contact_method: values.method,
      preferred_contact_detail: values.detail,
    });
    return value ? [{ label: REGISTRATION_CONTACT_HEADING, value }] : [];
  }
  const handle = values.instagramHandle.trim();
  return handle ? [{ label: "Instagram", value: handle }] : [];
}

/**
 * Party size, the under-18 answer and its contacts, options, the event's
 * questions (#1501) and profile questions (#1744), and notes -- the order
 * step 2 asks them in.
 */
export function eventSummaryRows({
  partySize,
  partyIncludesMinor,
  minorContacts,
  confirmedMinimumAge = null,
  registrationOptions,
  optionCounts,
  answers = [],
  ride = null,
  notes,
}: {
  partySize: string;
  partyIncludesMinor: string;
  minorContacts: MinorContactValues;
  /**
   * #1417, #1782. The age confirmed: set only where the event asked and the
   * box was ticked.
   */
  confirmedMinimumAge?: MinimumAge | null;
  registrationOptions: RegistrationOptionsQuestion | null;
  optionCounts: OptionCounts;
  /** #1501. The answered questions, from `answerSummaryRows`. */
  answers?: RegistrationSummaryRow[];
  /** #2004. The seats asked for on the partner ride, or null for none. */
  ride?: RideDraft | null;
  notes: string;
}): RegistrationSummaryRow[] {
  const rows: RegistrationSummaryRow[] = [
    { label: "Number attending", value: partySize.trim() || "1" },
  ];

  const minor = optionLabel(PARTY_INCLUDES_MINOR_OPTIONS, partyIncludesMinor);
  if (minor) rows.push({ label: "Anyone under 18", value: minor });
  if (partyIncludesMinor === "yes") {
    const contact = (name: string, phone: string) =>
      [name.trim(), phone.trim()].filter(Boolean).join(", ");
    rows.push(
      {
        label: "Accompanying adult",
        value: contact(
          minorContacts.accompanyingAdultName,
          minorContacts.accompanyingAdultPhone,
        ),
      },
      {
        label: "Emergency contact",
        value: contact(
          minorContacts.emergencyContactName,
          minorContacts.emergencyContactPhone,
        ),
      },
    );
  }

  if (confirmedMinimumAge) {
    rows.push({
      label: "Ages",
      value: minimumAgeConfirmationLabel(confirmedMinimumAge),
    });
  }

  if (registrationOptions) {
    const chosen = registrationOptions.options
      .filter((option) => (optionCounts[option.id] ?? 0) > 0)
      .map((option) => `${optionCounts[option.id]} × ${option.label}`);
    if (chosen.length > 0) {
      rows.push({
        label: registrationOptions.prompt,
        value: chosen.join(", "),
      });
    }
  }

  rows.push(...answers);

  if (ride) {
    const { seats, riders } = rideRequestFrom(ride);
    rows.push({
      label: "Ride",
      value: `${seatsText(seats)}: ${riders.map((rider) => rider.name).join(", ")}`,
    });
  }

  if (notes.trim()) rows.push({ label: "Notes", value: notes.trim() });
  return rows;
}
