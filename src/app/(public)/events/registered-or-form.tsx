"use client";

import { useState, type ReactNode } from "react";

/**
 * "You're registered", or the form (#2017).
 *
 * Registering revalidates this page, so the server's next render already
 * knows about the registration. Swapping to `registered` then would take away
 * the form's own success screen, and the questions on it, mid-answer. So a
 * page that has shown the form keeps it until it is opened again.
 */
export function RegisteredOrForm({
  registered,
  form,
}: {
  /** What an existing registration shows, or null without one. */
  registered: ReactNode;
  form: ReactNode;
}) {
  const [keepsForm, setKeepsForm] = useState(registered === null);
  // Cancelled from this page: the form comes back, to stay.
  if (registered === null && !keepsForm) setKeepsForm(true);
  return keepsForm ? form : registered;
}
