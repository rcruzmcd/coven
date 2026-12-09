"use client";

import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PronounsField } from "@/components/pronouns-field";
import { InstagramOrContactFields } from "@/components/instagram-or-contact-fields";
import { contactError, type ContactValues } from "@/lib/registration-contact";
import type { PersonFormState } from "./person-form-fields";

/**
 * The new-person form a volunteer hands to a walk-in at the door. Only what
 * the guest can answer themselves, one field per row so it reads on a phone:
 * no address, type, roles or staff notes. Email and an Instagram handle (or
 * "I don't have Instagram" and a way to reach them) are required here even
 * where the full person form leaves them optional.
 */
export function WalkInPersonFields({
  form,
  update,
  contact,
  onContactChange,
  idPrefix,
}: {
  form: PersonFormState;
  update: <K extends keyof PersonFormState>(
    key: K,
    value: PersonFormState[K],
  ) => void;
  contact: ContactValues;
  onContactChange: (next: ContactValues) => void;
  idPrefix: string;
}) {
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-name`} required>
          Name
        </FieldLabel>
        <Input
          id={`${idPrefix}-name`}
          required
          autoComplete="name"
          value={form.name}
          onChange={(event) => update("name", event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-preferredName`}>
          Preferred name
        </FieldLabel>
        <Input
          id={`${idPrefix}-preferredName`}
          placeholder="Optional"
          value={form.preferredName}
          onChange={(event) => update("preferredName", event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-email`} required>
          Email
        </FieldLabel>
        <Input
          id={`${idPrefix}-email`}
          type="email"
          required
          autoComplete="email"
          value={form.email}
          onChange={(event) => update("email", event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-phone`}>Phone</FieldLabel>
        <Input
          id={`${idPrefix}-phone`}
          type="tel"
          placeholder="Optional"
          autoComplete="tel"
          value={form.phone}
          onChange={(event) => update("phone", event.target.value)}
        />
      </Field>
      <PronounsField
        id={`${idPrefix}-pronouns`}
        value={form.pronouns}
        onChange={(value) => update("pronouns", value)}
      />
      <InstagramOrContactFields
        idPrefix={idPrefix}
        values={contact}
        onChange={onContactChange}
        required
        emailDescription="Leave blank to use the email above."
      />
    </>
  );
}

/** What stops the walk-in form from creating the person, or null. */
export function walkInPersonError(
  form: PersonFormState,
  contact: ContactValues,
): string | null {
  if (!form.name.trim()) return "Please enter a name.";
  if (!form.email.trim()) return "Please enter an email address.";
  return contactError(contact, true);
}
