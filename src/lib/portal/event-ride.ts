import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { offeredRideMethods } from "@/lib/partner-ride";
import {
  hasIncompleteRiders,
  isAwaitingPayment,
  type EventRide,
  type StaffRideBooking,
} from "@/lib/partner-ride-bookings";
import type { RideBookingStatus } from "@/lib/partner-ride-request";
import { parseRideStops } from "@/lib/ride-riders";
import { parseRideWaiverSource } from "@/lib/ride-waiver";
import {
  getRidePaymentMethods,
  ownWaiverInForce,
} from "@/lib/registration-settings";

type BookingRow = {
  id: string;
  registration_id: string;
  seats: number;
  unit_price: number;
  payment_method: string;
  reference_code: string;
  status: RideBookingStatus;
  created_at: string;
  payment_reported_at: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
  instructions_sent_at: string | null;
  last_reminded_at: string | null;
  refunded_at: string | null;
  refunded_by: string | null;
  refund_kept_at: string | null;
  refund_kept_by: string | null;
  registration: {
    name: string | null;
    email: string | null;
    is_test: boolean;
  } | null;
  riders: {
    id: string;
    position: number;
    name: string | null;
    email: string | null;
    phone: string | null;
    stop_key: string | null;
    waiver_completed_at: string | null;
    waiver_marked_by: string | null;
    waiver_accepted_at: string | null;
    waiver_guardian_name: string | null;
    waiver_link_sent_at: string | null;
  }[];
};

/**
 * The event's partner ride and every booking on it (#2005), read at
 * `events: view` under RLS. Null when the switch is off, no ride is set up or
 * the read fails, which hides every ride surface rather than showing figures
 * it could not check. Test registrations (#1764) hold no seats and are left
 * out; a cancelled registration's booking is kept, since it may owe a refund.
 */
export async function loadEventRide(
  supabase: SupabaseClient,
  eventId: string,
): Promise<EventRide> {
  const { data: event } = await supabase
    .from("events")
    .select(
      "starts_at, minimum_age, partner_ride_enabled, ride:event_partner_rides(company_name, seats, price_per_seat, payment_deadline, payment_methods, waiver_url, waiver_instructions, stops, waiver_source)",
    )
    .eq("id", eventId)
    .maybeSingle<{
      starts_at: string;
      minimum_age: number | null;
      partner_ride_enabled: boolean;
      ride: {
        company_name: string;
        seats: number;
        price_per_seat: number;
        payment_deadline: string | null;
        payment_methods: string[];
        waiver_url: string | null;
        waiver_instructions: string | null;
        stops: unknown;
        waiver_source: string;
      } | null;
    }>();
  if (!event?.partner_ride_enabled || !event.ride) return null;
  const { ride } = event;

  const waiverSource = parseRideWaiverSource(ride.waiver_source);

  const [bookings, markers, tenantMethods, ownWaiver] = await Promise.all([
    supabase
      .from("event_ride_bookings")
      .select(
        "id, registration_id, seats, unit_price, payment_method, reference_code, status, created_at, payment_reported_at, confirmed_at, confirmed_by, instructions_sent_at, last_reminded_at, refunded_at, refunded_by, refund_kept_at, refund_kept_by, registration:event_registrations(name, email, is_test), riders:event_ride_booking_riders(id, position, name, email, phone, stop_key, waiver_completed_at, waiver_marked_by, waiver_accepted_at, waiver_guardian_name, waiver_link_sent_at)",
      )
      .eq("event_id", eventId)
      .order("created_at", { ascending: true })
      .overrideTypes<BookingRow[], { merge: false }>(),
    // A failure only loses the "by" on a confirmation, a refund or a waiver.
    supabase.rpc("event_ride_markers", { p_event_id: eventId }),
    getRidePaymentMethods(supabase),
    waiverSource === "organization" ? ownWaiverInForce(supabase) : false,
  ]);
  if (bookings.error) return null;

  const names = new Map(
    ((markers.data ?? []) as { user_id: string; name: string | null }[]).map(
      (row) => [row.user_id, row.name],
    ),
  );
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const methods = tenantMethods ?? [];
  const paymentDeadline = ride.payment_deadline ?? event.starts_at;
  const deadlinePassed = Date.parse(paymentDeadline) < Date.now();

  const stops = parseRideStops(ride.stops);

  return {
    companyName: ride.company_name,
    seats: ride.seats,
    pricePerSeat: Number(ride.price_per_seat),
    paymentDeadline,
    paymentMethods: offeredRideMethods(ride, methods),
    waiverSource,
    hasWaiver:
      waiverSource === "company"
        ? Boolean(ride.waiver_url?.trim() || ride.waiver_instructions?.trim())
        : ownWaiver,
    minorsAllowed: (event.minimum_age ?? 0) < 18,
    stops,
    bookings: (bookings.data ?? [])
      .filter((row) => !row.registration?.is_test)
      .map((row): StaffRideBooking => {
        const riders = [...row.riders]
          .sort((a, b) => a.position - b.position)
          .map((rider) => ({
            id: rider.id,
            name: rider.name,
            email: rider.email,
            phone: rider.phone,
            stop: rider.stop_key,
            waiverCompletedAt:
              waiverSource === "organization"
                ? rider.waiver_accepted_at
                : rider.waiver_completed_at,
            waiverMarkedByName:
              waiverSource === "organization"
                ? null
                : nameOf(rider.waiver_marked_by),
            waiverGuardianName: rider.waiver_guardian_name,
            waiverLinkSentAt: rider.waiver_link_sent_at,
          }));
        return {
          id: row.id,
          registrationId: row.registration_id,
          name: row.registration?.name?.trim() || "Registrant",
          hasEmail: Boolean(row.registration?.email?.trim()),
          seats: row.seats,
          amount: row.seats * Number(row.unit_price),
          paymentMethod:
            methods.find((method) => method.key === row.payment_method)
              ?.label ?? row.payment_method,
          referenceCode: row.reference_code,
          status: row.status,
          requestedAt: row.created_at,
          paymentReportedAt: row.payment_reported_at,
          confirmedAt: row.confirmed_at,
          confirmedByName: nameOf(row.confirmed_by),
          instructionsSentAt: row.instructions_sent_at,
          lastRemindedAt: row.last_reminded_at,
          refundedAt: row.refunded_at,
          refundKeptAt: row.refund_kept_at,
          refundSettledByName: nameOf(row.refunded_by ?? row.refund_kept_by),
          pastDeadline: deadlinePassed && isAwaitingPayment(row),
          needsWaiver: waiverSource !== "none",
          detailsMissing: hasIncompleteRiders(
            { status: row.status, riders },
            stops,
          ),
          riders,
        };
      }),
  };
}
