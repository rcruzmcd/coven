import { NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isPageVisible } from "@/lib/page-visibility";
import { isValidGivingUrl } from "@/lib/giving";

/**
 * `/events/e/[id]/give` (#1953): one stable address for an event's giving
 * link, the per-event counterpart of `/support/donate` (#1389). A flyer, a QR
 * code or a bio keeps working when the organization changes the link.
 *
 * Serves both `share_only` and `public` links: following a link the
 * organization handed out is the point. `public_event_giving_url()` returns
 * only the URL, so a share-only link never reaches `public_events`, and null
 * -- a 404 here -- for an unset link, an event that isn't public, or one past
 * its giving end date.
 *
 * The Events section's page-visibility slot is checked here because a route
 * handler renders no layout, so `(public)/events/layout.tsx` never runs.
 *
 * NOT RATE LIMITED, for the same reason as `/support/donate`: a GET with no
 * side effect that answers with a redirect.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isPageVisible("events"))) notFound();

  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  // A malformed id is a Postgres uuid error, which is a 404 like any other.
  const { data, error } = await supabase.rpc("public_event_giving_url", {
    p_event_id: id,
  });
  const url = typeof data === "string" ? data.trim() : "";
  // The column's check constraint already holds this; checked again so this
  // route never redirects anywhere a public page wouldn't link to.
  if (error || !url || !isValidGivingUrl(url)) notFound();

  // 302 with `no-store`: the destination is a setting that can change today.
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
