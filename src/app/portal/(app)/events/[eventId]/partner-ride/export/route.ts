import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkEventAccess } from "@/lib/auth/event-access";
import { loadEventRide } from "@/lib/portal/event-ride";
import { rideRidersCsv, rideRidersCsvFilename } from "../../../ride-riders-csv";

/**
 * "Download riders (CSV)" on the partner ride page (#2005). Gated on
 * `events: manage`, like the carpools export: the file is the ride company's
 * guest list, with each rider's contact details -- see `ride-riders-csv.ts`.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await context.params;
  const supabase = await createSupabaseServerClient();
  const denied = await checkEventAccess(supabase, {
    table: "event_ride_bookings",
    level: "manage",
    eventId,
  });
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: 403 });
  }

  const [event, ride] = await Promise.all([
    supabase.from("events").select("name").eq("id", eventId).maybeSingle(),
    loadEventRide(supabase, eventId),
  ]);

  if (event.error) {
    return NextResponse.json(
      { error: "Could not build the export. Please try again." },
      { status: 500 },
    );
  }
  if (!event.data) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }
  if (!ride) {
    return NextResponse.json(
      { error: "This event doesn't offer a partner ride." },
      { status: 404 },
    );
  }

  const csv = rideRidersCsv(ride);
  const filename = rideRidersCsvFilename(
    event.data.name,
    new Date().toISOString().slice(0, 10),
  );
  // The byte-order mark makes Excel read the file as UTF-8.
  return new NextResponse(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
