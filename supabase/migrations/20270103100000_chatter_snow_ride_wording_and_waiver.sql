-- Chatter Snow's partner ride: say plainly that a seat isn't confirmed until
-- it is paid for, and use its own waiver.
--
-- 1. The notice, only where it is still the text 20261231100000 left.
-- 2. The OvrRide ride on "Seen Snowboarding @ Darkside" takes Chatter Snow's
--    waiver (#2015): OvrRide has none of its own for it. Only while it is still
--    on the default, with no company link, and nobody has booked.
--
-- Both name the tenant, so every other database is untouched.

update public.site_content c
   set value = jsonb_set(c.value, '{0}', to_jsonb(
         'You pay Chatter Snow for this ride. Your seat on the bus is not confirmed until we''ve received your payment.'::text))
  from public.tenants t
 where t.id = c.tenant_id
   and t.slug = 'chatter-snow'
   and c.key = 'events.partner_ride_notice'
   and jsonb_typeof(c.value) = 'array'
   and c.value ->> 0 = 'You pay Chatter Snow for this ride. Your seat is held when you ask for it, and confirmed once we''ve received your payment.';

update public.event_partner_rides r
   set waiver_source = 'organization'
  from public.tenants t
 where t.id = r.tenant_id
   and t.slug = 'chatter-snow'
   and r.event_id = '9247bcf7-b0f4-4950-a627-8c044c4ed3db'
   and r.waiver_source = 'company'
   and r.waiver_url is null
   and not exists (
     select 1 from public.event_ride_bookings b where b.event_id = r.event_id
   );
