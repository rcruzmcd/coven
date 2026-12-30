import { afterResponse } from "@/lib/api/after-response";
import { publicWrite, unwrapId } from "@/lib/api/handler";
import { eventRegistrationSchema } from "@/lib/api/schemas";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { issueConfirmationAnswersLink } from "@/lib/notifications/registration-answer-self-links";
import { sendEventRegistrationConfirmation } from "@/lib/notifications/submission-notifications";

/**
 * Register for an event. Capacity, the deadline, whether registration is open
 * at all and whether the Events module is even enabled are all decided inside
 * `register_for_event()`, not here: this handler is one more caller of an RPC
 * that has always had to defend itself against `curl`.
 */
const route = publicWrite<
  typeof eventRegistrationSchema,
  { tenant: string; event: string }
>(
  eventRegistrationSchema,
  async ({ supabase, params, body, clientIp, siteUrl }) => {
    const id = unwrapId(
      await supabase.rpc("register_for_event", {
        p_event_id: params.event,
        p_name: body.name,
        p_email: body.email,
        p_phone: body.phone ?? null,
        p_party_size: body.party_size,
        p_notes: body.notes ?? null,
        p_instagram_handle: body.instagram_handle ?? null,
        // #1647. Ignored by an organization that does not require a handle;
        // one that does refuses a body with neither a handle nor these.
        p_has_no_instagram: body.has_no_instagram ?? undefined,
        p_preferred_contact_method: body.preferred_contact_method ?? undefined,
        p_preferred_contact_detail: body.preferred_contact_detail ?? undefined,
        p_pronouns: body.pronouns ?? null,
        // #685. `undefined` rather than null for the question itself, so a
        // caller that says nothing leaves the RPC's own default in place and
        // the row records that nobody was asked. A caller that says `true`
        // gets MINOR_CONTACTS_REQUIRED unless the four arrive with it.
        p_party_includes_minor: body.party_includes_minor ?? undefined,
        p_accompanying_adult_name: body.accompanying_adult_name ?? null,
        p_accompanying_adult_phone: body.accompanying_adult_phone ?? null,
        p_emergency_contact_name: body.emergency_contact_name ?? null,
        p_emergency_contact_phone: body.emergency_contact_phone ?? null,
        // #1366. `undefined` for both, so a caller that sends neither leaves
        // the RPC's own defaults in place -- which is the right answer for
        // every tenant that has adopted no waiver, and the only answer for a
        // caller written before the question existed. A tenant that has
        // adopted one refuses the registration instead of taking it without
        // the agreement it says governs taking part.
        p_waiver_accepted: body.waiver_accepted ?? undefined,
        p_waiver_version: body.waiver_version ?? undefined,
        // #599, and `undefined` here is load-bearing rather than tidy: it is
        // how "this caller did not ask" reaches the RPC, which records null
        // instead of inventing either answer. A `false` is a decline and is
        // stored as one. The words the answer is recorded against come from
        // the organization's own row, never from this body.
        p_photo_consent: body.photo_consent ?? undefined,
        // #1407. `undefined` leaves the RPC's default, which an event with
        // registration options refuses.
        p_option_counts: body.option_counts ?? undefined,
        // #1501
        p_answers: body.answers ?? undefined,
        // #1417. `undefined` leaves the RPC's default, which an 18+ event
        // refuses.
        p_adults_only_confirmed: body.adults_only_confirmed ?? undefined,
        // #2004. `undefined` for no ride; a ride that cannot be had refuses
        // the registration.
        p_ride_seats: (
          body.partner_ride?.riders ?? body.partner_ride?.rider_names
        )?.length,
        p_ride_riders: body.partner_ride?.riders,
        p_ride_rider_names: body.partner_ride?.rider_names,
        p_ride_payment_method: body.partner_ride?.payment_method,
        p_ip_address: clientIp,
      }),
    );

    afterResponse(async () => {
      const admin = createSupabaseAdminClient();
      await sendEventRegistrationConfirmation(admin, {
        registrationId: id,
        siteUrl,
        // #2004. Where they say they have paid and see it confirmed.
        answersLink: body.partner_ride
          ? await issueConfirmationAnswersLink(admin, id)
          : null,
      });
    });

    return { id };
  },
);

export const POST = route.POST;
export const OPTIONS = route.OPTIONS;
