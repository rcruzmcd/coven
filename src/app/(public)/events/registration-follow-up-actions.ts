"use server";

import { parseAttendedBefore } from "@/lib/attended-before";
import { getClientIp } from "@/lib/get-client-ip";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  parseProfileAnswers,
  saveRegistrationProfileAnswers,
} from "./registration-profile-answers";

export type RegistrationFollowUpResult = { error: string } | { success: true };

const NOT_SAVED =
  "We couldn't save all of your answers. You're still registered. Please try again, or skip this.";

/**
 * Saves the questions asked after registering (#2017), signed in or not. The
 * registration's id is the credential, for a day, and the RPCs check it.
 *
 * One message for every refusal: the reasons (an old registration, a changed
 * question, the rate limit) are not the registrant's to fix, and naming them
 * could say something about the record the registration matched. Trying again
 * after half of it saved is safe, since both writes just set the answer.
 */
export async function saveRegistrationFollowUpAction(
  registrationId: string,
  formData: FormData,
): Promise<RegistrationFollowUpResult> {
  const profile = parseProfileAnswers(formData);
  if ("error" in profile) return { error: NOT_SAVED };
  const attendedBefore = parseAttendedBefore(formData.get("attendedBefore"));

  const supabase = await createSupabaseServerClient();
  const ipAddress = await getClientIp();

  let attendedFailed = false;
  if (attendedBefore !== null) {
    const { error } = await supabase.rpc("save_registrant_attended_before", {
      p_registration_id: registrationId,
      p_attended_before: attendedBefore,
      p_ip_address: ipAddress ?? undefined,
    });
    attendedFailed = error !== null;
  }
  const profileError = await saveRegistrationProfileAnswers(supabase, {
    registrationId,
    answers: profile.answers,
    ipAddress,
  });

  return attendedFailed || profileError
    ? { error: NOT_SAVED }
    : { success: true };
}
