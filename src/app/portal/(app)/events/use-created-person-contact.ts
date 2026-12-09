"use client";

import { useState } from "react";
import type { ContactValues } from "@/lib/registration-contact";

/**
 * The Instagram-or-contact answer the walk-in create form gives alongside a
 * new person. It belongs on the registration, so the dialog holds it until it
 * saves one -- keyed to the person it was given for, so picking someone else
 * instead drops it.
 */
export function useCreatedPersonContact() {
  const [created, setCreated] = useState<{
    personId: string;
    contact: ContactValues;
  } | null>(null);

  return {
    remember(personId: string, contact?: ContactValues) {
      setCreated(contact ? { personId, contact } : null);
    },
    contactFor(personId: string): ContactValues | null {
      return created?.personId === personId ? created.contact : null;
    },
    clear() {
      setCreated(null);
    },
  };
}
