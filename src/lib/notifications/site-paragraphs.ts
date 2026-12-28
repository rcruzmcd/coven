import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSiteContent, type SiteContentRow } from "@/lib/site-content";

/**
 * A tenant's published paragraphs for one Site Content slot, for mail sent on
 * the service-role client, which has no request host to resolve a public site
 * from. Only the published value counts -- a draft is not being served -- and
 * no row, or a read that fails, is the platform default, as the public page
 * would show.
 */
export async function loadSiteParagraphs(
  admin: SupabaseClient,
  tenantId: string,
  key: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("site_content")
    .select("key, value")
    .eq("tenant_id", tenantId)
    .eq("key", key)
    .not("value", "is", null);
  if (error) {
    console.error(
      `[site-paragraphs] could not read ${key}; sending the default`,
      error,
    );
  }
  return resolveSiteContent((data ?? []) as SiteContentRow[]).paragraphs(key);
}
