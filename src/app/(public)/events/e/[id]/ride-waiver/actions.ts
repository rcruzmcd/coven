"use server";

import { getClientIp } from "@/lib/get-client-ip";
import {
  hashConfirmationToken,
  isConfirmationToken,
} from "@/lib/notifications/notification-email-token";
import { RIDE_WAIVER_ERROR_MESSAGES } from "@/lib/ride-waiver";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AcceptRideWaiverResult = { error: string } | { success: true };

/**
 * One rider accepting the organization's waiver (#2015). No session: the link
 * reached their own inbox, and it accepts for one rider and nobody else.
 */
export async function acceptRideWaiverAction(input: {
  token: string;
  /** The version on screen, which must still be the one in force. */
  version: number;
  accepted: boolean;
  /** Null for the rider themselves; a parent or guardian's own name. */
  guardianName: string | null;
}): Promise<AcceptRideWaiverResult> {
  if (!isConfirmationToken(input.token)) {
    return { error: RIDE_WAIVER_ERROR_MESSAGES.LINK_INVALID };
  }
  if (input.accepted !== true) {
    return { error: "Tick the box to accept the waiver." };
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("accept_ride_waiver_by_token", {
    p_token_hash: hashConfirmationToken(input.token),
    p_version: input.version,
    // The generated type has no nullable arguments; null is the rider.
    p_guardian_name: input.guardianName as string,
    p_ip_address: await getClientIp(),
  });
  return error
    ? {
        error:
          RIDE_WAIVER_ERROR_MESSAGES[error.message] ??
          "Could not save that. Please try again.",
      }
    : { success: true };
}
