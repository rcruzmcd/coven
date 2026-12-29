import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadSiteParagraphs } from "@/lib/notifications/site-paragraphs";

export const CARPOOL_COST_NOTICE_KEY = "events.carpool_cost_notice";

/** A tenant's published cost-split notice (#1650), for outbound mail. */
export function loadCarpoolCostNotice(
  admin: SupabaseClient,
  tenantId: string,
): Promise<string[]> {
  return loadSiteParagraphs(admin, tenantId, CARPOOL_COST_NOTICE_KEY);
}
