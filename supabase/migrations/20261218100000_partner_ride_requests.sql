-- #2004 (part of #2002): registrants ask for partner ride seats, say they have
-- paid, and see where it stands. #2003 holds the tables and the rules; this is
-- the way in for somebody registering, and for somebody already registered.
--
--   1. ride_offer(): what is on offer -- company, pickup, price, seats left,
--      deadline, and how to pay. public_event_partner_ride() serves it for a
--      public event; the registrant's own reads carry it for any event. The
--      payment handle and instructions are in it, because the review step shows
--      them before the form is sent. The waiver link never is.
--   2. my_ride_booking() and ride_booking_by_token() now return the booking,
--      the offer and the party size together, since the card needs all three.
--   3. Request, "I've paid" and cancel, each once for a signed-in registrant
--      and once for an answers link. "I've paid" is a claim: it moves
--      requested -> payment_reported and nothing else. A confirmed booking is
--      not the registrant's to cancel (RIDE_CONFIRMED).
--   4. The two registration RPCs take a ride, in the registration's own
--      transaction: a ride that cannot be had refuses the registration, so the
--      form is kept and nothing is half done.
--   5. The answers link is issued for an event with a ride, as #1647 and #1651
--      did for theirs: without an account it is the only way back to the card.
--   6. Chatter Snow's copy of the `events.partner_ride_notice` slot.

-- ---------------------------------------------------------------------------
-- 1. The offer
-- ---------------------------------------------------------------------------

create function public.ride_offer(p_tenant_id uuid, p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'company_name', ride.company_name,
           'pickup_details', ride.pickup_details,
           'return_details', ride.return_details,
           'price_per_seat', ride.price_per_seat,
           'seats_left', greatest(ride.seats - public.ride_seats_held(p_tenant_id, p_event_id), 0),
           'payment_deadline', coalesce(ride.payment_deadline, e.starts_at),
           'deadline_passed', now() > coalesce(ride.payment_deadline, e.starts_at),
           'time_zone', e.timezone,
           'payment_methods', methods.list
         )
    from public.events e
    join public.event_partner_rides ride
      on ride.event_id = e.id and ride.tenant_id = e.tenant_id
    cross join lateral (
      select jsonb_agg(m.value order by m.position) as list
        from jsonb_array_elements(public.tenant_ride_payment_methods(p_tenant_id))
               with ordinality as m(value, position)
       where m.value ->> 'key' = any (ride.payment_methods)
    ) methods
   where e.id = p_event_id
     and e.tenant_id = p_tenant_id
     and e.partner_ride_enabled
     and e.starts_at > now()
     and methods.list is not null;
$$;

comment on function public.ride_offer(uuid, uuid) is
  'An event''s partner ride as somebody deciding on it sees it (#2004): company, pickup and return, price, seats left, deadline and the payment methods it takes. Null with the switch off, no ride saved, no payment method, or once the event has started. Never the waiver link. Internal: callers decide who may see the event.';

revoke execute on function public.ride_offer(uuid, uuid) from public, anon, authenticated;

-- public_events is the gate: this tenant's published events, or a staff
-- preview (#1764).
create function public.public_event_partner_ride(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.ride_offer(public.public_tenant_id(), e.id)
    from public.public_events e
   where e.id = p_event_id;
$$;

comment on function public.public_event_partner_ride(uuid) is
  'The ride_offer() of a public event on this host (#2004), or null.';

revoke execute on function public.public_event_partner_ride(uuid) from public;
grant execute on function public.public_event_partner_ride(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. A registrant's own view
-- ---------------------------------------------------------------------------

create function public.registrant_ride(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when v.booking is not null or v.offer is not null then
           jsonb_build_object(
             'booking', v.booking,
             'offer', v.offer,
             'party_size', v.party_size,
             'time_zone', v.timezone
           )
         end
    from (
      select public.ride_booking_card(r.id) as booking,
             public.ride_offer(r.tenant_id, r.event_id) as offer,
             r.party_size,
             e.timezone
        from public.event_registrations r
        join public.events e on e.id = r.event_id and e.tenant_id = r.tenant_id
       where r.id = p_registration_id
    ) v;
$$;

comment on function public.registrant_ride(uuid) is
  'What the "Your ride" card shows (#2004): this registration''s ride_booking_card() and the event''s ride_offer(), either of which may be null, with the party size a request is held to. Null when there is neither. Internal: my_ride_booking() and ride_booking_by_token() decide whose it is.';

revoke execute on function public.registrant_ride(uuid) from public, anon, authenticated;

create or replace function public.my_ride_booking(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.registrant_ride(r.id)
    from public.event_registrations r
   where r.id = p_registration_id
     and r.cancelled_at is null
     and r.person_id = public.my_constituent_person_id('events');
$$;

comment on function public.my_ride_booking(uuid) is
  'The signed-in caller''s own registrant_ride() (#2003, #2004): null where the registration is not theirs or is cancelled.';

create or replace function public.ride_booking_by_token(p_token_hash text, p_ip_address inet)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
begin
  if not public.check_rate_limit('ride_booking_by_token', p_ip_address, 30, interval '15 minutes') then
    raise exception 'Too many attempts. Please try again later.';
  end if;

  -- LINK_INVALID for anything unknown, expired, superseded, cancelled or
  -- another tenant's.
  select * into v_request
    from public.resolve_registration_answer_request(p_token_hash, false);

  return public.registrant_ride(v_request.registration_id);
end;
$$;

comment on function public.ride_booking_by_token(text, inet) is
  'The registrant_ride() behind a live answers link (#2003, #2004), for registrants with no account. LINK_INVALID as get_registration_answer_request(); rate-limited per IP.';

-- The confirmation and ride emails read the booking on the service-role client.
grant execute on function public.ride_booking_card(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Request, report a payment, cancel
-- ---------------------------------------------------------------------------

-- The event row first, then the registration: create_ride_booking() takes the
-- first anyway, and holding the second keeps a cancellation from slipping
-- between its check and the booking, which would hold seats for nobody.
create function public.request_registrant_ride(
  p_tenant_id uuid,
  p_registration_id uuid,
  p_seats integer,
  p_rider_names text[],
  p_payment_method text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
begin
  select r.event_id into v_event_id
    from public.event_registrations r
   where r.id = p_registration_id and r.tenant_id = p_tenant_id;

  perform 1 from public.events
   where id = v_event_id and tenant_id = p_tenant_id
     for update;
  perform 1 from public.event_registrations
   where id = p_registration_id and tenant_id = p_tenant_id
     for update;

  return public.create_ride_booking(
    p_tenant_id, v_event_id, p_registration_id, p_seats, p_rider_names, p_payment_method
  );
end;
$$;

comment on function public.request_registrant_ride(uuid, uuid, integer, text[], text) is
  'create_ride_booking() for somebody already registered (#2004). Internal: callers decide whose registration it is.';

-- A second tap, or one after staff confirmed, changes nothing and is no error.
create function public.report_registrant_ride_payment(p_tenant_id uuid, p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
begin
  select b.id, b.status into v_booking
    from public.event_ride_bookings b
    join public.events e on e.id = b.event_id and e.tenant_id = b.tenant_id
   where b.registration_id = p_registration_id
     and b.tenant_id = p_tenant_id
     and b.status <> 'cancelled'
     and e.partner_ride_enabled
     for update of b;
  if not found then
    raise exception 'RIDE_BOOKING_NOT_FOUND';
  end if;

  if v_booking.status = 'requested' then
    update public.event_ride_bookings
       set status = 'payment_reported',
           payment_reported_at = now(),
           payment_reported_by = auth.uid()
     where id = v_booking.id;
  end if;
end;
$$;

comment on function public.report_registrant_ride_payment(uuid, uuid) is
  'A registrant saying they have paid for their ride (#2004). A claim, not proof: requested becomes payment_reported, which only staff can confirm. RIDE_BOOKING_NOT_FOUND without a live booking. Internal.';

create function public.cancel_registrant_ride(p_tenant_id uuid, p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
begin
  select b.id, b.status into v_booking
    from public.event_ride_bookings b
    join public.events e on e.id = b.event_id and e.tenant_id = b.tenant_id
   where b.registration_id = p_registration_id
     and b.tenant_id = p_tenant_id
     and b.status <> 'cancelled'
     and e.partner_ride_enabled
     for update of b;
  if not found then
    raise exception 'RIDE_BOOKING_NOT_FOUND';
  end if;
  if v_booking.status = 'confirmed' then
    raise exception 'RIDE_CONFIRMED';
  end if;

  update public.event_ride_bookings
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = auth.uid()
   where id = v_booking.id;
end;
$$;

comment on function public.cancel_registrant_ride(uuid, uuid) is
  'A registrant giving up their ride seats (#2004); the event registration is untouched. RIDE_CONFIRMED once staff have confirmed the payment: that is the organization''s to undo. payment_reported_at is kept, so staff can see money may have been sent. Internal.';

revoke execute on function
  public.request_registrant_ride(uuid, uuid, integer, text[], text),
  public.report_registrant_ride_payment(uuid, uuid),
  public.cancel_registrant_ride(uuid, uuid)
  from public, anon, authenticated;

-- Whose registration it is, for the three signed-in functions below.
create function public.my_active_registration_tenant(p_registration_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
begin
  select r.tenant_id into v_tenant_id
    from public.event_registrations r
   where r.id = p_registration_id
     and r.cancelled_at is null
     and r.person_id = public.my_constituent_person_id('events');
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND';
  end if;
  return v_tenant_id;
end;
$$;

revoke execute on function public.my_active_registration_tenant(uuid) from public, anon, authenticated;

create function public.request_my_ride(
  p_registration_id uuid,
  p_seats integer,
  p_rider_names text[],
  p_payment_method text
) returns uuid
language sql
security definer
set search_path = public
as $$
  select public.request_registrant_ride(
    public.my_active_registration_tenant(p_registration_id),
    p_registration_id, p_seats, p_rider_names, p_payment_method
  );
$$;

create function public.report_my_ride_payment(p_registration_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select public.report_registrant_ride_payment(
    public.my_active_registration_tenant(p_registration_id), p_registration_id
  );
$$;

create function public.cancel_my_ride(p_registration_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select public.cancel_registrant_ride(
    public.my_active_registration_tenant(p_registration_id), p_registration_id
  );
$$;

comment on function public.request_my_ride(uuid, integer, text[], text) is
  'The signed-in caller asks for ride seats on their own registration (#2004); returns the booking. REGISTRATION_NOT_FOUND where it is not theirs or is cancelled, and create_ride_booking()''s refusals.';
comment on function public.report_my_ride_payment(uuid) is
  'The signed-in caller says they have paid for their ride (#2004). See report_registrant_ride_payment().';
comment on function public.cancel_my_ride(uuid) is
  'The signed-in caller gives up their ride seats (#2004). See cancel_registrant_ride().';

revoke execute on function
  public.request_my_ride(uuid, integer, text[], text),
  public.report_my_ride_payment(uuid),
  public.cancel_my_ride(uuid)
  from public, anon;
grant execute on function
  public.request_my_ride(uuid, integer, text[], text),
  public.report_my_ride_payment(uuid),
  public.cancel_my_ride(uuid)
  to authenticated;

create function public.request_ride_by_token(
  p_token_hash text,
  p_seats integer,
  p_rider_names text[],
  p_payment_method text,
  p_ip_address inet
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
begin
  if not public.check_rate_limit('change_ride_by_token', p_ip_address, 20, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;
  select * into v_request from public.resolve_registration_answer_request(p_token_hash, false);
  return public.request_registrant_ride(
    v_request.tenant_id, v_request.registration_id, p_seats, p_rider_names, p_payment_method
  );
end;
$$;

create function public.report_ride_payment_by_token(p_token_hash text, p_ip_address inet)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
begin
  if not public.check_rate_limit('change_ride_by_token', p_ip_address, 20, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;
  select * into v_request from public.resolve_registration_answer_request(p_token_hash, false);
  perform public.report_registrant_ride_payment(v_request.tenant_id, v_request.registration_id);
end;
$$;

create function public.cancel_ride_by_token(p_token_hash text, p_ip_address inet)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
begin
  if not public.check_rate_limit('change_ride_by_token', p_ip_address, 20, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;
  select * into v_request from public.resolve_registration_answer_request(p_token_hash, false);
  perform public.cancel_registrant_ride(v_request.tenant_id, v_request.registration_id);
end;
$$;

comment on function public.request_ride_by_token(text, integer, text[], text, inet) is
  'request_my_ride() through a live answers link (#2004). LINK_INVALID for a dead one, RATE_LIMITED per IP across the three *_by_token ride writes.';
comment on function public.report_ride_payment_by_token(text, inet) is
  'report_my_ride_payment() through a live answers link (#2004).';
comment on function public.cancel_ride_by_token(text, inet) is
  'cancel_my_ride() through a live answers link (#2004).';

revoke execute on function
  public.request_ride_by_token(text, integer, text[], text, inet),
  public.report_ride_payment_by_token(text, inet),
  public.cancel_ride_by_token(text, inet)
  from public;
grant execute on function
  public.request_ride_by_token(text, integer, text[], text, inet),
  public.report_ride_payment_by_token(text, inet),
  public.cancel_ride_by_token(text, inet)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. A ride with the registration
-- ---------------------------------------------------------------------------
-- Three trailing parameters, so each function is recreated from its own live
-- definition and the old signature dropped, as 20261108120000 does. A caller
-- that sends none of them registers exactly as before.

do $patch$
declare
  v_fn text;
  v_old regprocedure;
  v_new regprocedure;
  v_def text;
  v_comment text;
  v_edits text[][];
  i integer;
begin
  foreach v_fn in array array['register_for_event', 'register_myself_for_event'] loop
    select p.oid::regprocedure into strict v_old
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = v_fn;
    v_def := pg_get_functiondef(v_old);
    v_comment := obj_description(v_old::oid, 'pg_proc');

    v_edits := array[
      array[
        case v_fn
          when 'register_for_event' then 'p_preview boolean DEFAULT false)'
          else 'p_preferred_contact_detail text DEFAULT NULL::text)'
        end,
        case v_fn
          when 'register_for_event' then 'p_preview boolean DEFAULT false'
          else 'p_preferred_contact_detail text DEFAULT NULL::text'
        end || ', p_ride_seats integer DEFAULT NULL::integer, p_ride_rider_names text[] DEFAULT NULL::text[], p_ride_payment_method text DEFAULT NULL::text)'
      ],
      -- The lock an option cap takes, for the same reason, before the insert.
      array[
        E'  if v_event.capacity is null and exists (\n'
        '    select 1 from public.event_registration_options\n'
        '     where event_id = p_event_id and tenant_id = v_tenant_id and cap is not null\n'
        '  ) then\n',
        E'  -- #2004: ride seats are counted under it too.\n'
        '  if v_event.capacity is null and (p_ride_seats is not null or exists (\n'
        '    select 1 from public.event_registration_options\n'
        '     where event_id = p_event_id and tenant_id = v_tenant_id and cap is not null\n'
        '  )) then\n'
      ],
      array[
        E'  if v_event.auto_assign_discount_codes',
        E'  -- #2004. A refusal (RIDE_FULL and the rest) rolls the registration back.\n'
        '  if p_ride_seats is not null then\n'
        '    perform public.create_ride_booking(\n'
        '      v_tenant_id, p_event_id, v_registration_id,\n'
        '      p_ride_seats, p_ride_rider_names, p_ride_payment_method\n'
        '    );\n'
        '  end if;\n\n'
        '  if v_event.auto_assign_discount_codes'
      ]
    ];

    for i in 1 .. array_length(v_edits, 1) loop
      if (length(v_def) - length(replace(v_def, v_edits[i][1], ''))) <> length(v_edits[i][1]) then
        raise exception '#2004: expected one % in %', v_edits[i][1], v_fn;
      end if;
      v_def := replace(v_def, v_edits[i][1], v_edits[i][2]);
    end loop;

    execute format('drop function %s', v_old);
    execute v_def;

    select p.oid::regprocedure into strict v_new
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = v_fn;
    execute format('comment on function %s is %L', v_new,
      v_comment || ' With p_ride_seats (#2004) it also holds that many partner ride seats, one name each in p_ride_rider_names, through create_ride_booking(), whose refusals refuse the registration.');
    execute format('revoke execute on function %s from public, anon', v_new);
    execute format('grant execute on function %s to authenticated', v_new);
    if v_fn = 'register_for_event' then
      execute format('grant execute on function %s to anon', v_new);
    end if;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 5. The answers link
-- ---------------------------------------------------------------------------

do $patch$
declare
  v_fn constant regprocedure := 'public.issue_registration_answer_link(uuid, text, text)'::regprocedure;
  v_def text := pg_get_functiondef(v_fn);
  v_comment text := obj_description(v_fn::oid, 'pg_proc');
  v_from constant text := E'or e.carpools_enabled);';
  v_to constant text :=
    E'or e.carpools_enabled\n'
    '          -- #2004\n'
    '          or (e.partner_ride_enabled and exists (\n'
    '                select 1 from public.event_partner_rides ride\n'
    '                 where ride.event_id = e.id and ride.tenant_id = e.tenant_id\n'
    '              )));';
begin
  if (length(v_def) - length(replace(v_def, v_from, ''))) <> length(v_from) then
    raise exception '#2004: issue_registration_answer_link no longer matches';
  end if;
  execute replace(v_def, v_from, v_to);
  execute format('comment on function %s is %L', v_fn,
    v_comment || ' Since #2004 a partner ride with its settings saved counts as something on the page.');
end
$patch$;

-- ---------------------------------------------------------------------------
-- 6. Chatter Snow's copy
-- ---------------------------------------------------------------------------

-- 20261022160000's idiom: scoped by slug, an edit made before this runs wins,
-- and a no-op on a database without the tenant.
alter table public.site_content
  disable trigger set_updated_at,
  disable trigger audit_log_row;

with tenant as (
  select id from public.tenants where slug = 'chatter-snow'
)
insert into public.site_content (tenant_id, key, value, published_at)
select tenant.id, v.key, v.value::jsonb, now()
from tenant, (values
  ('events.partner_ride_notice', '["You pay Chatter Snow for this ride. Your seat is held when you ask for it, and confirmed once we''ve received your payment. After that we''ll send you the ride company''s own waiver to complete.", "The ride is separate from your registration: cancelling the ride doesn''t cancel your registration."]')
) as v(key, value)
on conflict (tenant_id, key) do nothing;

alter table public.site_content
  enable trigger set_updated_at,
  enable trigger audit_log_row;
