-- #2015, second half (part of #2002): whose waiver a partner ride needs.
--
-- #2003 assumed the ride company has its own. On a private charter the
-- organization may have to collect one itself, and on some rides nobody asks.
-- `event_partner_rides.waiver_source` says which: 'company' (as before),
-- 'organization' or 'none'.
--
-- THE ORGANIZATION'S WAIVER is the participant waiver it already publishes
-- (#686). Registering takes the registrant's own acceptance and nobody else's,
-- so each rider accepts for themselves, through a link sent to their own email
-- once the payment is confirmed. `waiver_accepted_at` and `waiver_version` are
-- that act. They are not `waiver_completed_at`, which is staff's note about
-- the company's waiver: neither ever stands in for the other, so switching the
-- source can't turn a tick into an acceptance.
--
-- UNDER 18. A booking gives a parent or guardian's email and phone for a rider
-- under 18, and the guardian accepts, giving their own name. Not offered on an
-- event with a minimum age of 18 or more.
--
-- THE LINK is one rider's. Only its hash is stored; the registrant is never
-- shown it, and it dies when the rider's name or email changes.

alter table public.event_partner_rides
  add column waiver_source text not null default 'company'
    constraint event_partner_rides_waiver_source_check
      check (waiver_source in ('company', 'organization', 'none'));

comment on column public.event_partner_rides.waiver_source is
  'Whose waiver each rider completes (#2015): the company''s (waiver_url, marked done by staff), the organization''s own published one (accepted by each rider through their link), or none.';

alter table public.event_ride_booking_riders
  add column waiver_version integer,
  add column waiver_accepted_at timestamptz,
  add column waiver_guardian_name text
    constraint event_ride_booking_riders_guardian_check
      check (waiver_guardian_name is null
             or (btrim(waiver_guardian_name) <> '' and char_length(waiver_guardian_name) <= 120)),
  add column waiver_token_hash text
    constraint event_ride_booking_riders_waiver_token_key unique,
  add column waiver_link_sent_at timestamptz,
  add constraint event_ride_booking_riders_acceptance_pair
    check ((waiver_version is null) = (waiver_accepted_at is null));

comment on column public.event_ride_booking_riders.waiver_accepted_at is
  'When this rider, or their parent or guardian, accepted the organization''s participant waiver (#2015); waiver_version says which. An acceptance, unlike waiver_completed_at. Kept when the registration is anonymized.';
comment on column public.event_ride_booking_riders.waiver_guardian_name is
  'Who accepted for a rider under 18 (#2015). Null where the rider accepted for themselves, and once the registration is anonymized.';

-- "or replace": 20261230100000 made it too, and both may run in one session.
create or replace function pg_temp.patch_function(p_name text, p_edits text[][], p_note text)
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

-- ---------------------------------------------------------------------------
-- 1. What counts as done
-- ---------------------------------------------------------------------------

create function public.ride_waiver_done(p_source text, p_completed_at timestamptz, p_accepted_at timestamptz)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case p_source
           when 'company' then p_completed_at is not null
           when 'organization' then p_accepted_at is not null
           else true
         end;
$$;

comment on function public.ride_waiver_done(text, timestamptz, timestamptz) is
  'Whether a rider has the waiver their ride needs (#2015). Internal.';

-- The version accepted_waiver_version() would record, or null for none in force.
create function public.waiver_version_in_force(p_tenant_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select max(v.version)
    from public.legal_document_versions v
   where v.tenant_id = p_tenant_id
     and v.document = 'waiver'
     and exists (
       select 1 from public.app_settings s
        where s.tenant_id = p_tenant_id
          and s.key = 'legal_publication.waiver'
          and s.value = to_jsonb(true)
     );
$$;

revoke execute on function
  public.ride_waiver_done(text, timestamptz, timestamptz),
  public.waiver_version_in_force(uuid)
  from public, anon, authenticated;

create function public.organization_waiver_in_force()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_any_event_access('event_partner_rides', 'view')
     and public.waiver_version_in_force((select public.current_tenant_id())) is not null;
$$;

comment on function public.organization_waiver_in_force() is
  'Whether the current tenant has a participant waiver riders could accept (#2015), for the ride''s settings and list. False without view access to any event''s ride.';

revoke execute on function public.organization_waiver_in_force() from public, anon;
grant execute on function public.organization_waiver_in_force() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Settings, reads, reminders
-- ---------------------------------------------------------------------------

do $patch$
declare
  v_fn regprocedure;
  v_def text;
  v_edit text[];
begin
  perform pg_temp.patch_function('save_event_partner_ride', array[
    array['p_stops jsonb DEFAULT NULL::jsonb)', 'p_stops jsonb DEFAULT NULL::jsonb, p_waiver_source text DEFAULT NULL::text)'],
    array[
      E'  if v_company is null then\n',
      E'  if p_waiver_source not in (''company'', ''organization'', ''none'') then\n'
      '    raise exception ''RIDE_WAIVER_SOURCE_INVALID'';\n'
      '  end if;\n'
      '  if v_company is null then\n'
    ],
    array[E'waiver_instructions, stops\n  ) values (', E'waiver_instructions, stops, waiver_source\n  ) values ('],
    array[E'coalesce(v_stops, ''[]''::jsonb)\n  )', E'coalesce(v_stops, ''[]''::jsonb), coalesce(p_waiver_source, ''company'')\n  )'],
    array[
      E'        stops = coalesce(v_stops, event_partner_rides.stops);',
      E'        stops = coalesce(v_stops, event_partner_rides.stops),\n'
      '        waiver_source = coalesce(p_waiver_source, event_partner_rides.waiver_source);'
    ]
  ], 'p_waiver_source (#2015) is company, organization or none, or null to keep it.');

  foreach v_edit slice 1 in array array[
    array[
      'ride_offer(uuid, uuid)',
      E'''stops'', ride.stops,\n',
      E'''stops'', ride.stops,\n           ''waiver_source'', ride.waiver_source,\n           ''minors_allowed'', coalesce(e.minimum_age, 0) < 18,\n'
    ],
    array[
      'ride_booking_card(uuid)',
      E'''stops'', ride.stops,\n',
      E'''stops'', ride.stops,\n           ''waiver_source'', ride.waiver_source,\n           ''minors_allowed'', coalesce(e.minimum_age, 0) < 18,\n'
    ],
    array[
      'ride_booking_card(uuid)',
      'rider.waiver_completed_at is not null',
      'public.ride_waiver_done(ride.waiver_source, rider.waiver_completed_at, rider.waiver_accepted_at)'
    ],
    array[
      'ride_booking_card(uuid)',
      E'case when b.status = ''confirmed'' then ride.waiver_url end',
      E'case when b.status = ''confirmed'' and ride.waiver_source = ''company'' then ride.waiver_url end'
    ],
    array[
      'ride_booking_card(uuid)',
      E'case when b.status = ''confirmed'' then ride.waiver_instructions end',
      E'case when b.status = ''confirmed'' and ride.waiver_source = ''company'' then ride.waiver_instructions end'
    ],
    array[
      'claim_ride_reminders(uuid, uuid[], text, boolean)',
      E'                 select 1 from public.event_ride_booking_riders rider\n                  where rider.booking_id = b.id and rider.waiver_completed_at is null\n',
      E'                 select 1 from public.event_ride_booking_riders rider\n'
      '                   join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id\n'
      '                  where rider.booking_id = b.id\n'
      '                    and not public.ride_waiver_done(ride.waiver_source, rider.waiver_completed_at, rider.waiver_accepted_at)\n'
    ],
    array[
      'set_ride_rider_waiver(uuid, boolean)',
      E'  if v_booking.status <> ''confirmed'' then\n',
      E'  -- #2015. Nobody accepts the organization''s own waiver for a rider.\n'
      '  if not exists (\n'
      '    select 1 from public.event_partner_rides ride\n'
      '     where ride.event_id = v_booking.event_id and ride.tenant_id = v_booking.tenant_id\n'
      '       and ride.waiver_source = ''company''\n'
      '  ) then\n'
      '    raise exception ''RIDE_WAIVER_NOT_STAFF'';\n'
      '  end if;\n'
      '  if v_booking.status <> ''confirmed'' then\n'
    ],
    -- Rule C. The acceptance stays, as a registration's own does; the
    -- guardian's name and the link go.
    array[
      'run_retention_purge(boolean, timestamptz, text, uuid)',
      'num_nonnulls(rider.name, rider.email, rider.phone) > 0',
      'num_nonnulls(rider.name, rider.email, rider.phone, rider.waiver_guardian_name) > 0'
    ],
    array[
      'run_retention_purge(boolean, timestamptz, text, uuid)',
      'set name = null, email = null, phone = null',
      E'set name = null, email = null, phone = null,\n                 waiver_guardian_name = null, waiver_token_hash = null'
    ]
  ] loop
    v_fn := ('public.' || v_edit[1])::regprocedure;
    v_def := pg_get_functiondef(v_fn);
    if (length(v_def) - length(replace(v_def, v_edit[2], ''))) <> length(v_edit[2]) then
      raise exception '#2015: % no longer matches: %', v_edit[1], v_edit[2];
    end if;
    execute replace(v_def, v_edit[2], v_edit[3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 3. Changing a rider
-- ---------------------------------------------------------------------------

drop function public.write_ride_riders(uuid, jsonb, boolean);

create function public.write_ride_riders(
  p_booking_id uuid,
  p_riders jsonb,
  p_lock_stops boolean,
  p_by_staff boolean default false
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seats integer;
  v_stops jsonb;
  v_source text;
begin
  select b.seats, ride.stops, ride.waiver_source into v_seats, v_stops, v_source
    from public.event_ride_bookings b
    join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id
   where b.id = p_booking_id;

  if exists (
    select 1
      from public.ride_riders_from(v_stops, p_riders, v_seats) sent
      join public.event_ride_booking_riders rider
        on rider.booking_id = p_booking_id and rider.position = sent.rider_position
     where rider.name is distinct from sent.name
       and case v_source
             when 'company' then rider.waiver_completed_at is not null
             when 'organization' then rider.waiver_accepted_at is not null and not p_by_staff
             else false
           end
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

  -- A new name is a new person, whose acceptance nobody has. A new address
  -- ends the link sent to the old one.
  update public.event_ride_booking_riders rider
     set name = sent.name,
         email = sent.email,
         phone = sent.phone,
         stop_key = sent.stop_key,
         waiver_version = case when rider.name is not distinct from sent.name then rider.waiver_version end,
         waiver_accepted_at = case when rider.name is not distinct from sent.name then rider.waiver_accepted_at end,
         waiver_guardian_name = case when rider.name is not distinct from sent.name then rider.waiver_guardian_name end,
         waiver_token_hash = case
           when rider.name is not distinct from sent.name and rider.email is not distinct from sent.email
             then rider.waiver_token_hash end,
         waiver_link_sent_at = case
           when rider.name is not distinct from sent.name and rider.email is not distinct from sent.email
             then rider.waiver_link_sent_at end
    from public.ride_riders_from(v_stops, p_riders, v_seats) sent
   where rider.booking_id = p_booking_id
     and rider.position = sent.rider_position;
end;
$$;

comment on function public.write_ride_riders(uuid, jsonb, boolean, boolean) is
  'Replaces the details of every rider on a booking (#2015), in seat order. ride_riders_from()''s refusals; RIDE_RIDER_HAS_WAIVER for renaming somebody whose waiver is done, except that staff may rename one who accepted the organization''s own, which clears the acceptance; with p_lock_stops, RIDE_STOP_LOCKED for changing a stop already chosen. A new name or email ends the rider''s waiver link. Internal.';

revoke execute on function public.write_ride_riders(uuid, jsonb, boolean, boolean) from public, anon, authenticated;

do $patch$
declare
  v_def text := pg_get_functiondef('public.update_ride_booking_riders(uuid, jsonb)'::regprocedure);
  v_from constant text := 'public.write_ride_riders(p_booking_id, p_riders, false)';
begin
  if strpos(v_def, v_from) = 0 then
    raise exception '#2015: update_ride_booking_riders no longer matches';
  end if;
  execute replace(v_def, v_from, 'public.write_ride_riders(p_booking_id, p_riders, false, true)');
end
$patch$;

-- ---------------------------------------------------------------------------
-- 4. Each rider's link
-- ---------------------------------------------------------------------------

create function public.ride_waiver_recipients(p_booking_id uuid)
returns table (rider_id uuid, name text, email text, link_sent_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ride record;
  v_version integer;
begin
  select b.tenant_id, r.name as registrant, r.email as registrant_email,
         r.waiver_version, r.waiver_accepted_at
    into v_ride
    from public.event_ride_bookings b
    join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id
    join public.events e on e.id = b.event_id and e.tenant_id = b.tenant_id
    join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id
   where b.id = p_booking_id
     and b.status = 'confirmed'
     and r.cancelled_at is null
     and not r.is_test
     and e.partner_ride_enabled
     and e.status <> 'cancelled'
     and coalesce(e.ends_at, e.starts_at + interval '1 day') > now()
     and ride.waiver_source = 'organization'
     for update of b;
  if not found then
    return;
  end if;
  v_version := public.waiver_version_in_force(v_ride.tenant_id);
  if v_version is null then
    return;
  end if;

  -- The registrant accepted this very version when they registered, so they
  -- aren't asked again. Only them: the same name at the same address.
  if v_ride.waiver_version = v_version then
    update public.event_ride_booking_riders rider
       set waiver_version = v_ride.waiver_version,
           waiver_accepted_at = v_ride.waiver_accepted_at
     where rider.id = (
       select own.id
         from public.event_ride_booking_riders own
        where own.booking_id = p_booking_id
          and lower(btrim(own.name)) = lower(btrim(v_ride.registrant))
          and lower(btrim(own.email)) = lower(btrim(v_ride.registrant_email))
        order by own.position
        limit 1
     )
       and rider.waiver_accepted_at is null;
  end if;

  return query
    select rider.id, rider.name, rider.email, rider.waiver_link_sent_at
      from public.event_ride_booking_riders rider
     where rider.booking_id = p_booking_id
       and rider.waiver_accepted_at is null
       and rider.name is not null
       and rider.email is not null
     order by rider.position;
end;
$$;

comment on function public.ride_waiver_recipients(uuid) is
  'The riders on a confirmed booking still to accept the organization''s waiver (#2015), after counting the registrant''s own acceptance of the version in force. None for another waiver source, a test, or an event that is over. Service role only.';

create function public.issue_ride_waiver_link(p_rider_id uuid, p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'LINK_INVALID';
  end if;
  update public.event_ride_booking_riders
     set waiver_token_hash = p_token_hash
   where id = p_rider_id and waiver_accepted_at is null;
  return found;
end;
$$;

comment on function public.issue_ride_waiver_link(uuid, text) is
  'Replaces a rider''s waiver link (#2015); false once they have accepted. Service role only.';

revoke execute on function
  public.ride_waiver_recipients(uuid),
  public.issue_ride_waiver_link(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.ride_waiver_recipients(uuid),
  public.issue_ride_waiver_link(uuid, text)
  to service_role;

create function public.resolve_ride_waiver_link(p_token_hash text)
returns table (rider_id uuid, tenant_id uuid, minors_allowed boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query
    select rider.id, rider.tenant_id, coalesce(e.minimum_age, 0) < 18
      from public.event_ride_booking_riders rider
      join public.event_ride_bookings b on b.id = rider.booking_id and b.tenant_id = rider.tenant_id
      join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id
      join public.events e on e.id = b.event_id and e.tenant_id = b.tenant_id
      join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id
     where rider.waiver_token_hash = p_token_hash
       and p_token_hash ~ '^[0-9a-f]{64}$'
       and rider.tenant_id = public.public_tenant_id()
       and b.status = 'confirmed'
       and r.cancelled_at is null
       and e.partner_ride_enabled
       and e.status <> 'cancelled'
       and coalesce(e.ends_at, e.starts_at + interval '1 day') > now()
       and ride.waiver_source = 'organization';
  if not found then
    raise exception 'LINK_INVALID';
  end if;
end;
$$;

revoke execute on function public.resolve_ride_waiver_link(text) from public, anon, authenticated;

create function public.ride_waiver_by_token(p_token_hash text, p_ip_address inet)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link record;
begin
  if not public.check_rate_limit('ride_waiver_by_token', p_ip_address, 30, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;
  select * into v_link from public.resolve_ride_waiver_link(p_token_hash);
  return (
    select jsonb_build_object(
             'event_id', e.id,
             'event_name', e.name,
             'company_name', ride.company_name,
             'rider_name', rider.name,
             'minors_allowed', v_link.minors_allowed,
             'accepted_at', rider.waiver_accepted_at,
             'version', rider.waiver_version
           )
      from public.event_ride_booking_riders rider
      join public.events e on e.id = rider.event_id and e.tenant_id = rider.tenant_id
      join public.event_partner_rides ride on ride.event_id = e.id and ride.tenant_id = e.tenant_id
     where rider.id = v_link.rider_id
  );
end;
$$;

comment on function public.ride_waiver_by_token(text, inet) is
  'What one rider''s waiver link opens (#2015): the event, the company and their own name, and whether they have accepted. Nothing about the other riders, the registrant or the payment. LINK_INVALID for anything dead, RATE_LIMITED per IP.';

create function public.accept_ride_waiver_by_token(
  p_token_hash text,
  p_version integer,
  p_guardian_name text,
  p_ip_address inet
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link record;
  v_guardian text := nullif(btrim(coalesce(p_guardian_name, '')), '');
  v_version integer;
begin
  if not public.check_rate_limit('accept_ride_waiver_by_token', p_ip_address, 20, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;
  select * into v_link from public.resolve_ride_waiver_link(p_token_hash);

  if v_guardian is not null and not v_link.minors_allowed then
    raise exception 'RIDE_GUARDIAN_NOT_ALLOWED';
  end if;
  -- An empty string is somebody who said they are the guardian and gave no name.
  if (p_guardian_name is not null and v_guardian is null) or char_length(v_guardian) > 120 then
    raise exception 'RIDE_GUARDIAN_NAME_INVALID';
  end if;
  -- Which words were on screen is the whole record, so a caller must say.
  if p_version is null then
    raise exception 'WAIVER_CHANGED';
  end if;
  v_version := public.accepted_waiver_version(v_link.tenant_id, true, p_version);
  if v_version is null then
    raise exception 'WAIVER_UNAVAILABLE';
  end if;

  -- The token again, so a link replaced meanwhile accepts nothing. Accepting
  -- twice keeps the first.
  update public.event_ride_booking_riders
     set waiver_version = v_version,
         waiver_accepted_at = now(),
         waiver_guardian_name = v_guardian
   where id = v_link.rider_id
     and waiver_token_hash = p_token_hash
     and waiver_accepted_at is null;
end;
$$;

comment on function public.accept_ride_waiver_by_token(text, integer, text, inet) is
  'One rider accepting the organization''s participant waiver through their own link (#2015), or their parent or guardian where p_guardian_name is given. Records the version in force, which must be p_version (WAIVER_CHANGED). RIDE_GUARDIAN_NOT_ALLOWED on an event of 18 and over, RIDE_GUARDIAN_NAME_INVALID, WAIVER_UNAVAILABLE, LINK_INVALID, RATE_LIMITED.';

revoke execute on function
  public.ride_waiver_by_token(text, inet),
  public.accept_ride_waiver_by_token(text, integer, text, inet)
  from public;
grant execute on function
  public.ride_waiver_by_token(text, inet),
  public.accept_ride_waiver_by_token(text, integer, text, inet)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Chatter Snow's notice
-- ---------------------------------------------------------------------------

-- The page now says whose waiver is coming, from the ride's own setting, so the
-- sentence promising the company's goes. Only where it is still #2004's text.
alter table public.site_content
  disable trigger set_updated_at,
  disable trigger audit_log_row;

update public.site_content c
   set value = jsonb_set(c.value, '{0}', to_jsonb(replace(
         c.value ->> 0,
         ' After that we''ll send you the ride company''s own waiver to complete.', '')))
  from public.tenants t
 where t.id = c.tenant_id
   and t.slug = 'chatter-snow'
   and c.key = 'events.partner_ride_notice'
   and jsonb_typeof(c.value) = 'array'
   and c.value ->> 0 like '% After that we''ll send you the ride company''s own waiver to complete.';

alter table public.site_content
  enable trigger set_updated_at,
  enable trigger audit_log_row;
