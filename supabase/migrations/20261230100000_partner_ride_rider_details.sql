-- #2015 (part of #2002): each rider's contact details and stop.
--
-- A ride company can need a guest list with everybody's name, email and phone,
-- and staff need to know how many people to expect at each stop. #2003 kept a
-- name per seat.
--
-- STOPS. `event_partner_rides.stops`, an array of {key, label, address,
-- departs_at} in the shape payment methods take: a key made once and stored on
-- the rider, so a renamed stop keeps its people. One stop per rider, for both
-- directions. A stop somebody is booked at can't be removed.
--
-- DETAILS. A booking made with p_riders needs a name, an email and a phone for
-- every seat, and a stop where the ride has any. A caller that sends only
-- p_rider_names -- the app version running while this deploys, or an API client
-- written before it -- still books, with details missing for staff to chase,
-- unless the ride has stops. `update_*_ride_riders()` fills them in later.

alter table public.event_partner_rides
  add column stops jsonb not null default '[]'::jsonb
    constraint event_partner_rides_stops_check
      check (jsonb_typeof(stops) = 'array' and jsonb_array_length(stops) <= 10);

comment on column public.event_partner_rides.stops is
  'Where riders are picked up and dropped off (#2015), an array of up to ten {key, label, address, departs_at}. Empty: riders aren''t asked. Written by save_event_partner_ride().';

alter table public.event_ride_booking_riders
  add column email text
    constraint event_ride_booking_riders_email_check
      check (email is null or (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254)),
  add column phone text
    constraint event_ride_booking_riders_phone_check
      check (phone is null or (btrim(phone) <> '' and char_length(phone) <= 40)),
  add column stop_key text;

comment on column public.event_ride_booking_riders.email is
  'The rider''s own (#2015), for the ride company''s guest list. Null on a booking made without it, and once the registration is anonymized.';
comment on column public.event_ride_booking_riders.stop_key is
  'The key of the event_partner_rides.stops entry they use both ways (#2015). Null where none was asked for.';

-- ---------------------------------------------------------------------------
-- 1. Riders as they are sent
-- ---------------------------------------------------------------------------

create function public.ride_riders_from(p_stops jsonb, p_riders jsonb, p_seats integer)
returns table (rider_position integer, name text, email text, phone text, stop_key text)
language plpgsql
stable
set search_path = public
as $$
begin
  if p_riders is null or jsonb_typeof(p_riders) <> 'array'
     or jsonb_array_length(p_riders) is distinct from p_seats then
    raise exception 'RIDE_RIDERS_INVALID';
  end if;

  for rider_position, name, email, phone, stop_key in
    select t.i::integer,
           btrim(coalesce(t.r ->> 'name', '')),
           lower(btrim(coalesce(t.r ->> 'email', ''))),
           btrim(coalesce(t.r ->> 'phone', '')),
           nullif(btrim(coalesce(t.r ->> 'stop', '')), '')
      from jsonb_array_elements(p_riders) with ordinality as t(r, i)
     order by t.i
  loop
    if name = '' or char_length(name) > 120 then
      raise exception 'RIDE_RIDERS_INVALID';
    end if;
    if email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(email) > 254 then
      raise exception 'RIDE_RIDER_EMAIL_INVALID';
    end if;
    -- Seven digits is the shortest number anybody could ring.
    if char_length(phone) > 40 or char_length(regexp_replace(phone, '\D', '', 'g')) < 7 then
      raise exception 'RIDE_RIDER_PHONE_INVALID';
    end if;
    if jsonb_array_length(p_stops) = 0 then
      stop_key := null;
    elsif stop_key is null or not exists (
      select 1 from jsonb_array_elements(p_stops) s where s ->> 'key' = stop_key
    ) then
      raise exception 'RIDE_STOP_INVALID';
    end if;
    return next;
  end loop;
end;
$$;

comment on function public.ride_riders_from(jsonb, jsonb, integer) is
  'Checks and tidies an array of {name, email, phone, stop} against a ride''s stops (#2015), one per seat. RIDE_RIDERS_INVALID (count or name), RIDE_RIDER_EMAIL_INVALID, RIDE_RIDER_PHONE_INVALID, RIDE_STOP_INVALID. Internal.';

revoke execute on function public.ride_riders_from(jsonb, jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The ride's settings
-- ---------------------------------------------------------------------------

-- Patched from the live definitions, as 20261218100000 does: each function
-- gains one trailing parameter with a default, so an existing caller is
-- unaffected, and the old signature is dropped.
create function pg_temp.patch_function(p_name text, p_edits text[][], p_note text)
returns void
language plpgsql
as $$
declare
  v_old regprocedure;
  v_new regprocedure;
  v_def text;
  v_comment text;
  v_acl aclitem[];
  v_role text;
  i integer;
begin
  select p.oid::regprocedure, p.proacl into strict v_old, v_acl
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = p_name;
  v_def := pg_get_functiondef(v_old);
  v_comment := obj_description(v_old::oid, 'pg_proc');

  for i in 1 .. array_length(p_edits, 1) loop
    if (length(v_def) - length(replace(v_def, p_edits[i][1], ''))) <> length(p_edits[i][1]) then
      raise exception '#2015: expected one % in %', p_edits[i][1], p_name;
    end if;
    v_def := replace(v_def, p_edits[i][1], p_edits[i][2]);
  end loop;

  execute format('drop function %s', v_old);
  execute v_def;

  select p.oid::regprocedure into strict v_new
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = p_name;
  execute format('comment on function %s is %L', v_new, v_comment || ' ' || p_note);
  -- Exactly who could call it before.
  execute format('revoke execute on function %s from public, anon, authenticated, service_role', v_new);
  for v_role in
    select r.rolname
      from aclexplode(v_acl) a
      join pg_roles r on r.oid = a.grantee
     where a.privilege_type = 'EXECUTE'
       and r.rolname in ('anon', 'authenticated', 'service_role')
  loop
    execute format('grant execute on function %s to %I', v_new, v_role);
  end loop;
end;
$$;

create function public.ride_stops_from(p_stops jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_stop jsonb;
  v_key text;
  v_keys text[] := '{}';
  v_departs timestamptz;
  v_result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 10 then
    raise exception 'RIDE_STOPS_INVALID';
  end if;
  for v_stop in select * from jsonb_array_elements(p_stops) loop
    v_key := v_stop ->> 'key';
    if v_key is null or v_key !~ '^[a-z0-9][a-z0-9_-]{0,49}$' or v_key = any (v_keys)
       or btrim(coalesce(v_stop ->> 'label', '')) = ''
       or char_length(v_stop ->> 'label') > 80
       or char_length(coalesce(v_stop ->> 'address', '')) > 200 then
      raise exception 'RIDE_STOPS_INVALID';
    end if;
    begin
      v_departs := nullif(btrim(coalesce(v_stop ->> 'departs_at', '')), '')::timestamptz;
    exception when others then
      raise exception 'RIDE_STOPS_INVALID';
    end;
    v_keys := array_append(v_keys, v_key);
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'key', v_key,
      'label', btrim(v_stop ->> 'label'),
      'address', nullif(btrim(coalesce(v_stop ->> 'address', '')), ''),
      'departs_at', v_departs
    ));
  end loop;
  return v_result;
end;
$$;

comment on function public.ride_stops_from(jsonb) is
  'Checks and tidies event_partner_rides.stops (#2015): up to ten, each with its own key, a label and optionally an address and a departure time. RIDE_STOPS_INVALID otherwise. Internal.';

revoke execute on function public.ride_stops_from(jsonb) from public, anon, authenticated;

select pg_temp.patch_function('save_event_partner_ride', array[
  array['p_waiver_instructions text)', 'p_waiver_instructions text, p_stops jsonb DEFAULT NULL::jsonb)'],
  array[
    E'  v_methods text[] :=',
    E'  -- #2015. Null, from a caller that doesn''t know about stops, keeps them.\n'
    '  v_stops jsonb := case when p_stops is not null then public.ride_stops_from(p_stops) end;\n'
    '  v_methods text[] :='
  ],
  -- create_ride_booking() takes this lock, so nobody is booked at a stop while
  -- it is being removed.
  array[
    E'   where e.id = p_event_id and e.tenant_id = v_tenant_id;\n',
    E'   where e.id = p_event_id and e.tenant_id = v_tenant_id\n     for update;\n'
  ],
  array[
    E'  insert into public.event_partner_rides (\n',
    E'  if v_stops is not null and exists (\n'
    '    select 1\n'
    '      from public.event_ride_booking_riders rider\n'
    '      join public.event_ride_bookings b on b.id = rider.booking_id and b.tenant_id = rider.tenant_id\n'
    '      join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id\n'
    '     where b.event_id = p_event_id and b.tenant_id = v_tenant_id\n'
    '       and b.status <> ''cancelled'' and not r.is_test\n'
    '       and rider.stop_key is not null\n'
    '       and not exists (select 1 from jsonb_array_elements(v_stops) s where s ->> ''key'' = rider.stop_key)\n'
    '  ) then\n'
    '    raise exception ''RIDE_STOP_IN_USE'';\n'
    '  end if;\n\n'
    '  insert into public.event_partner_rides (\n'
  ],
  array[E'    waiver_url, waiver_instructions\n  ) values (', E'    waiver_url, waiver_instructions, stops\n  ) values ('],
  array[E'    v_waiver_url, v_waiver_text\n  )', E'    v_waiver_url, v_waiver_text, coalesce(v_stops, ''[]''::jsonb)\n  )'],
  array[
    E'        waiver_instructions = excluded.waiver_instructions;',
    E'        waiver_instructions = excluded.waiver_instructions,\n'
    '        stops = coalesce(v_stops, event_partner_rides.stops);'
  ]
], 'p_stops (#2015) replaces the ride''s stops, or keeps them when null; RIDE_STOPS_INVALID, and RIDE_STOP_IN_USE for removing one a rider is booked at.');

-- ---------------------------------------------------------------------------
-- 3. Booking
-- ---------------------------------------------------------------------------

select pg_temp.patch_function('create_ride_booking', array[
  array['p_enforce_deadline boolean DEFAULT true)', 'p_enforce_deadline boolean DEFAULT true, p_riders jsonb DEFAULT NULL::jsonb)'],
  array[
    E'  if cardinality(v_names) <> p_seats\n',
    E'  -- #2015. Names alone can''t say who boards where.\n'
    '  if p_riders is null and jsonb_array_length(v_ride.stops) > 0 then\n'
    '    raise exception ''RIDE_STOP_INVALID'';\n'
    '  end if;\n'
    '  if p_riders is not null then\n'
    '    perform public.ride_riders_from(v_ride.stops, p_riders, p_seats);\n'
    '  elsif cardinality(v_names) <> p_seats\n'
  ],
  array[
    E'  insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position, name)\n',
    E'  if p_riders is not null then\n'
    '    insert into public.event_ride_booking_riders\n'
    '      (tenant_id, event_id, booking_id, position, name, email, phone, stop_key)\n'
    '    select p_tenant_id, p_event_id, v_id, r.rider_position, r.name, r.email, r.phone, r.stop_key\n'
    '      from public.ride_riders_from(v_ride.stops, p_riders, p_seats) r;\n'
    '    return v_id;\n'
    '  end if;\n\n'
    '  insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position, name)\n'
  ]
], 'With p_riders (#2015), an array of {name, email, phone, stop}, every rider''s details are required and p_rider_names is ignored: ride_riders_from()''s refusals. Without it the riders have names only, which a ride with stops refuses (RIDE_STOP_INVALID).');

do $patch$
declare
  v_note constant text := 'p_riders (#2015) carries each rider''s name, email, phone and stop.';
begin
  perform pg_temp.patch_function('request_registrant_ride', array[
    array['p_payment_method text)', 'p_payment_method text, p_riders jsonb DEFAULT NULL::jsonb)'],
    array[E'p_seats, p_rider_names, p_payment_method\n', E'p_seats, p_rider_names, p_payment_method,\n    p_riders => p_riders\n']
  ], v_note);
  perform pg_temp.patch_function('request_my_ride', array[
    array['p_payment_method text)', 'p_payment_method text, p_riders jsonb DEFAULT NULL::jsonb)'],
    array[E'p_seats, p_rider_names, p_payment_method\n', E'p_seats, p_rider_names, p_payment_method, p_riders\n']
  ], v_note);
  perform pg_temp.patch_function('request_ride_by_token', array[
    array['p_ip_address inet)', 'p_ip_address inet, p_riders jsonb DEFAULT NULL::jsonb)'],
    array[E'p_seats, p_rider_names, p_payment_method\n', E'p_seats, p_rider_names, p_payment_method, p_riders\n']
  ], v_note);
  perform pg_temp.patch_function('add_ride_booking', array[
    array['p_payment_method text)', 'p_payment_method text, p_riders jsonb DEFAULT NULL::jsonb)'],
    array['p_rider_names, p_payment_method, false', 'p_rider_names, p_payment_method, false, p_riders']
  ], v_note);
  perform pg_temp.patch_function('register_for_event', array[
    array['p_ride_payment_method text DEFAULT NULL::text)', 'p_ride_payment_method text DEFAULT NULL::text, p_ride_riders jsonb DEFAULT NULL::jsonb)'],
    array[E'p_ride_seats, p_ride_rider_names, p_ride_payment_method\n', E'p_ride_seats, p_ride_rider_names, p_ride_payment_method,\n      p_riders => p_ride_riders\n']
  ], 'p_ride_riders (#2015) carries each rider''s name, email, phone and stop.');
  perform pg_temp.patch_function('register_myself_for_event', array[
    array['p_ride_payment_method text DEFAULT NULL::text)', 'p_ride_payment_method text DEFAULT NULL::text, p_ride_riders jsonb DEFAULT NULL::jsonb)'],
    array[E'p_ride_seats, p_ride_rider_names, p_ride_payment_method\n', E'p_ride_seats, p_ride_rider_names, p_ride_payment_method,\n      p_riders => p_ride_riders\n']
  ], 'p_ride_riders (#2015) carries each rider''s name, email, phone and stop.');
end
$patch$;

-- ---------------------------------------------------------------------------
-- 4. What a registrant sees
-- ---------------------------------------------------------------------------

do $patch$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.ride_offer(uuid, uuid)'::regprocedure);
  if strpos(v_def, E'''return_details'', ride.return_details,\n') = 0 then
    raise exception '#2015: ride_offer no longer matches';
  end if;
  execute replace(v_def,
    E'''return_details'', ride.return_details,\n',
    E'''return_details'', ride.return_details,\n           ''stops'', ride.stops,\n');

  v_def := pg_get_functiondef('public.ride_booking_card(uuid)'::regprocedure);
  if strpos(v_def, E'''return_details'', ride.return_details,\n') = 0
     or strpos(v_def, E'''name'', rider.name,\n') = 0 then
    raise exception '#2015: ride_booking_card no longer matches';
  end if;
  v_def := replace(v_def,
    E'''return_details'', ride.return_details,\n',
    E'''return_details'', ride.return_details,\n'
    '           ''stops'', ride.stops,\n'
    '           ''deadline_passed'', now() > coalesce(ride.payment_deadline, e.starts_at),\n'
    '           ''started'', now() >= e.starts_at,\n');
  execute replace(v_def,
    E'''name'', rider.name,\n',
    E'''name'', rider.name,\n'
    '                      ''email'', rider.email,\n'
    '                      ''phone'', rider.phone,\n'
    '                      ''stop'', rider.stop_key,\n');
end
$patch$;

-- ---------------------------------------------------------------------------
-- 5. Changing a booking's riders
-- ---------------------------------------------------------------------------

-- The caller holds the booking's row lock.
create function public.write_ride_riders(
  p_booking_id uuid,
  p_riders jsonb,
  p_lock_stops boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seats integer;
  v_stops jsonb;
begin
  select b.seats, ride.stops into v_seats, v_stops
    from public.event_ride_bookings b
    join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id
   where b.id = p_booking_id;

  if exists (
    select 1
      from public.ride_riders_from(v_stops, p_riders, v_seats) sent
      join public.event_ride_booking_riders rider
        on rider.booking_id = p_booking_id and rider.position = sent.rider_position
     where rider.waiver_completed_at is not null and rider.name is distinct from sent.name
  ) then
    raise exception 'RIDE_RIDER_HAS_WAIVER';
  end if;
  if p_lock_stops and exists (
    select 1
      from public.ride_riders_from(v_stops, p_riders, v_seats) sent
      join public.event_ride_booking_riders rider
        on rider.booking_id = p_booking_id and rider.position = sent.rider_position
     where rider.stop_key is not null and rider.stop_key is distinct from sent.stop_key
  ) then
    raise exception 'RIDE_STOP_LOCKED';
  end if;

  update public.event_ride_booking_riders rider
     set name = sent.name, email = sent.email, phone = sent.phone, stop_key = sent.stop_key
    from public.ride_riders_from(v_stops, p_riders, v_seats) sent
   where rider.booking_id = p_booking_id
     and rider.position = sent.rider_position;
end;
$$;

comment on function public.write_ride_riders(uuid, jsonb, boolean) is
  'Replaces the details of every rider on a booking (#2015), in seat order. ride_riders_from()''s refusals; RIDE_RIDER_HAS_WAIVER for renaming somebody whose waiver is marked done, since that waiver is the other person''s; with p_lock_stops, RIDE_STOP_LOCKED for changing a stop already chosen. Internal.';

create function public.update_registrant_ride_riders(
  p_tenant_id uuid,
  p_registration_id uuid,
  p_riders jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
begin
  -- The event first, as every other ride write that reads the stops does.
  select e.starts_at, coalesce(ride.payment_deadline, e.starts_at) as deadline, e.id as event_id
    into v_booking
    from public.event_registrations r
    join public.events e on e.id = r.event_id and e.tenant_id = r.tenant_id
    join public.event_partner_rides ride on ride.event_id = e.id and ride.tenant_id = e.tenant_id
   where r.id = p_registration_id and r.tenant_id = p_tenant_id and e.partner_ride_enabled
     for update of e;
  if not found then
    raise exception 'RIDE_BOOKING_NOT_FOUND';
  end if;
  if now() >= v_booking.starts_at then
    raise exception 'RIDE_STARTED';
  end if;

  perform 1 from public.event_ride_bookings b
   where b.registration_id = p_registration_id
     and b.tenant_id = p_tenant_id
     and b.status <> 'cancelled'
     for update;
  if not found then
    raise exception 'RIDE_BOOKING_NOT_FOUND';
  end if;

  perform public.write_ride_riders(b.id, p_riders, now() > v_booking.deadline)
     from public.event_ride_bookings b
    where b.registration_id = p_registration_id
      and b.tenant_id = p_tenant_id
      and b.status <> 'cancelled';
end;
$$;

comment on function public.update_registrant_ride_riders(uuid, uuid, jsonb) is
  'A registrant completing or correcting their riders'' details (#2015) until the event starts. After the payment deadline a stop already chosen is staff''s to change (RIDE_STOP_LOCKED). RIDE_BOOKING_NOT_FOUND, RIDE_STARTED, and write_ride_riders()''s refusals. Internal.';

revoke execute on function
  public.write_ride_riders(uuid, jsonb, boolean),
  public.update_registrant_ride_riders(uuid, uuid, jsonb)
  from public, anon, authenticated;

create function public.update_my_ride_riders(p_registration_id uuid, p_riders jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  select public.update_registrant_ride_riders(
    public.my_active_registration_tenant(p_registration_id), p_registration_id, p_riders
  );
$$;

comment on function public.update_my_ride_riders(uuid, jsonb) is
  'update_registrant_ride_riders() for the signed-in caller''s own registration (#2015).';

create function public.update_ride_riders_by_token(p_token_hash text, p_riders jsonb, p_ip_address inet)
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
  perform public.update_registrant_ride_riders(v_request.tenant_id, v_request.registration_id, p_riders);
end;
$$;

comment on function public.update_ride_riders_by_token(text, jsonb, inet) is
  'update_my_ride_riders() through a live answers link (#2015).';

create function public.update_ride_booking_riders(p_booking_id uuid, p_riders jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings;
begin
  -- The event's lock before the booking's, as create_ride_booking() orders them.
  perform 1
     from public.events e
     join public.event_ride_bookings b on b.event_id = e.id and b.tenant_id = e.tenant_id
    where b.id = p_booking_id
      and b.tenant_id = (select public.current_tenant_id())
      and public.has_event_access(b.event_id, 'event_ride_bookings', 'manage')
      for update of e;
  v_booking := public.ride_booking_for_staff(p_booking_id);
  if v_booking.status = 'cancelled' then
    raise exception 'RIDE_CANCELLED';
  end if;
  perform public.write_ride_riders(p_booking_id, p_riders, false);
end;
$$;

comment on function public.update_ride_booking_riders(uuid, jsonb) is
  'Staff completing or correcting a booking''s riders, their stops included, at any time (#2015). ride_booking_for_staff()''s refusals, RIDE_CANCELLED, and write_ride_riders()''s.';

revoke execute on function
  public.update_my_ride_riders(uuid, jsonb),
  public.update_ride_booking_riders(uuid, jsonb)
  from public, anon;
grant execute on function
  public.update_my_ride_riders(uuid, jsonb),
  public.update_ride_booking_riders(uuid, jsonb)
  to authenticated;
revoke execute on function public.update_ride_riders_by_token(text, jsonb, inet) from public;
grant execute on function public.update_ride_riders_by_token(text, jsonb, inet) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Retention
-- ---------------------------------------------------------------------------

-- Rule C, where #2003 clears the names. The stop stays: it is a headcount.
do $patch$
declare
  v_fn constant regprocedure := 'public.run_retention_purge(boolean, timestamptz, text, uuid)'::regprocedure;
  v_def text := pg_get_functiondef(v_fn);
  v_edit text[];
  v_edits constant text[][] := array[
    array['and rider.name is not null)', 'and num_nonnulls(rider.name, rider.email, rider.phone) > 0)'],
    array[
      E'          update public.event_ride_booking_riders rider\n             set name = null\n',
      E'          update public.event_ride_booking_riders rider\n             set name = null, email = null, phone = null\n'
    ]
  ];
begin
  foreach v_edit slice 1 in array v_edits loop
    if (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) then
      raise exception '#2015: run_retention_purge no longer matches: %', v_edit[1];
    end if;
    v_def := replace(v_def, v_edit[1], v_edit[2]);
  end loop;
  execute v_def;
end
$patch$;
