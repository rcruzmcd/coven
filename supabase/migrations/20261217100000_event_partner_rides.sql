-- #2003 (part of #2002): a partner ride on an event -- the ride on offer, who
-- asked for seats on it, and who is riding.
--
-- For some events the organization arranges transportation with an outside
-- company, collects the money itself, and once a payment is confirmed sends
-- the rider to the company's own waiver. This is the storage and its rules;
-- the registrant's form and card are #2004, the staff list is #2005, revenue
-- and refunds are #2006, reminders are #2007. It is separate from Carpools
-- (#1649), and an event can have both.
--
-- THE SWITCH. `events.partner_ride_enabled`, off by default. Off, nothing
-- about the ride shows anywhere; the settings and bookings are kept.
--
-- THE RIDE. `event_partner_rides`, one row per event, once staff save it.
-- `payment_methods` holds the keys of the tenant's ride payment methods this
-- event takes. A ride can be requested only with the switch on, a row saved,
-- and at least one of those keys still in the tenant's list.
--
-- PAYMENT METHODS. Tenant-wide, `app_settings` key
-- `partner_rides.payment_methods`, in the shape gear requests use. Its own
-- setting rather than `gear_requests.payment_methods`: that one is written at
-- `inventory: manage` inside a module a tenant may not have, and its
-- instructions are about postage.
--
-- BOOKINGS. A registration has at most one live booking. `unit_price` is
-- copied when the seats are requested, so a later price change never reprices
-- anyone. requested -> payment_reported -> confirmed, plus cancelled; staff
-- may confirm straight from requested. The waiver is per rider, not a status.
--
-- SEATS are held from the request on. create_ride_booking() counts them under
-- the event row's lock, the one registration capacity and option caps take
-- (#1407), so concurrent requests queue. A registration RPC that also calls
-- it must take that lock BEFORE inserting its registration, for the deadlock
-- register_for_event() describes. Test registrations (#1764) hold no seats.
--
-- THE WAIVER LINK is on no public view. A registrant's own read returns it
-- only for a confirmed booking (ride_booking_card()).

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------

alter table public.events
  add column partner_ride_enabled boolean not null default false;

comment on column public.events.partner_ride_enabled is
  'Whether the event offers a ride with an outside company (#2003). Off hides it everywhere; event_partner_rides and its bookings are kept.';

create table public.event_partner_rides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default public.default_tenant_id(),
  event_id uuid not null,
  company_name text not null
    constraint event_partner_rides_company_name_check
      check (btrim(company_name) <> '' and char_length(company_name) <= 120),
  pickup_details text
    constraint event_partner_rides_pickup_check
      check (pickup_details is null or (btrim(pickup_details) <> '' and char_length(pickup_details) <= 1000)),
  return_details text
    constraint event_partner_rides_return_check
      check (return_details is null or (btrim(return_details) <> '' and char_length(return_details) <= 1000)),
  price_per_seat numeric(10,2) not null
    constraint event_partner_rides_price_check check (price_per_seat > 0),
  seats integer not null
    constraint event_partner_rides_seats_check check (seats between 1 and 1000),
  -- Null: until the event starts.
  payment_deadline timestamptz,
  payment_methods text[] not null default '{}',
  -- is_valid_giving_url() is the product's one rule for an outside https link.
  waiver_url text
    constraint event_partner_rides_waiver_url_check
      check (waiver_url is null or public.is_valid_giving_url(waiver_url)),
  waiver_instructions text
    constraint event_partner_rides_waiver_instructions_check
      check (waiver_instructions is null or (btrim(waiver_instructions) <> '' and char_length(waiver_instructions) <= 2000)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Written by set_updated_at().
  updated_by uuid references auth.users (id) on delete set null,
  constraint event_partner_rides_tenant_event_key unique (tenant_id, event_id),
  constraint event_partner_rides_event_fkey
    foreign key (tenant_id, event_id)
    references public.events (tenant_id, id) on delete cascade
);

comment on table public.event_partner_rides is
  'The ride an event offers with an outside company (#2003): company, pickup and return, price and number of seats, payment deadline (null: until the event starts), the partner_rides.payment_methods keys it takes, and the company''s waiver link and instructions. Read at events: view; written only by save_event_partner_ride().';
comment on column public.event_partner_rides.waiver_url is
  'The company''s own waiver. Staff see it; a registrant only on a confirmed booking (ride_booking_card()). Never expose it through a public view.';

create table public.event_ride_bookings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default public.default_tenant_id(),
  event_id uuid not null,
  registration_id uuid not null,
  seats integer not null
    constraint event_ride_bookings_seats_check check (seats > 0),
  unit_price numeric(10,2) not null
    constraint event_ride_bookings_unit_price_check check (unit_price > 0),
  payment_method text not null,
  reference_code text not null,
  status text not null default 'requested'
    constraint event_ride_bookings_status_check
      check (status in ('requested', 'payment_reported', 'confirmed', 'cancelled')),
  -- Each *_by is an auth user, null for a registrant without an account.
  payment_reported_at timestamptz,
  payment_reported_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  refunded_at timestamptz,
  refunded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Written by set_updated_at().
  updated_by uuid references auth.users (id) on delete set null,
  constraint event_ride_bookings_tenant_id_id_key unique (tenant_id, id),
  constraint event_ride_bookings_reference_key unique (tenant_id, reference_code),
  constraint event_ride_bookings_event_fkey
    foreign key (tenant_id, event_id)
    references public.events (tenant_id, id) on delete cascade,
  constraint event_ride_bookings_registration_fkey
    foreign key (tenant_id, registration_id)
    references public.event_registrations (tenant_id, id) on delete cascade,
  -- A status has its time. A cancelled booking keeps confirmed_at, which is
  -- what says money had been taken.
  constraint event_ride_bookings_status_times check (
    (status <> 'payment_reported' or payment_reported_at is not null)
    and (status <> 'confirmed' or confirmed_at is not null)
    and (status not in ('requested', 'payment_reported') or confirmed_at is null)
    and ((status = 'cancelled') = (cancelled_at is not null))
  ),
  constraint event_ride_bookings_refund_scope check (
    refunded_at is null or (status = 'cancelled' and confirmed_at is not null)
  )
);

comment on table public.event_ride_bookings is
  'A registration''s seats on its event''s partner ride (#2003): seats, the price copied when they were requested, how it will be paid, the reference code to pay with, and where it stands. Seats are held until cancelled. Read at events: view; written only by functions. Holds no names, so it survives anonymizing the registration.';

-- At most one live booking per registration.
create unique index event_ride_bookings_live_key
  on public.event_ride_bookings (registration_id)
  where status <> 'cancelled';
create index event_ride_bookings_event_idx on public.event_ride_bookings (event_id, status);
create index event_ride_bookings_registration_idx on public.event_ride_bookings (registration_id);

create table public.event_ride_booking_riders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default public.default_tenant_id(),
  event_id uuid not null,
  booking_id uuid not null,
  position integer not null
    constraint event_ride_booking_riders_position_check check (position > 0),
  -- Null once the registration is anonymized.
  name text
    constraint event_ride_booking_riders_name_check
      check (name is null or (btrim(name) <> '' and char_length(name) <= 120)),
  waiver_completed_at timestamptz,
  waiver_marked_by uuid references auth.users (id) on delete set null,
  constraint event_ride_booking_riders_position_key unique (booking_id, position),
  constraint event_ride_booking_riders_event_fkey
    foreign key (tenant_id, event_id)
    references public.events (tenant_id, id) on delete cascade,
  constraint event_ride_booking_riders_booking_fkey
    foreign key (tenant_id, booking_id)
    references public.event_ride_bookings (tenant_id, id) on delete cascade
);

comment on table public.event_ride_booking_riders is
  'One person per seat of a partner ride booking (#2003), and when staff marked their waiver with the company done. That is a staff note, not an acceptance. Read at events: view; written only by functions.';

create index event_ride_booking_riders_event_idx on public.event_ride_booking_riders (event_id);

create trigger set_updated_at before update on public.event_partner_rides
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.event_ride_bookings
  for each row execute function public.set_updated_at();

insert into public.audited_tables (table_name, pk_column) values
  ('event_partner_rides', 'id'),
  ('event_ride_bookings', 'id');

create trigger audit_log_row after insert or update or delete
  on public.event_partner_rides
  for each row execute function public.audit_log_row();
create trigger audit_log_row after insert or update or delete
  on public.event_ride_bookings
  for each row execute function public.audit_log_row();

-- ---------------------------------------------------------------------------
-- 2. Reads: events: view, or a grant on the Registrations area (#1686)
-- ---------------------------------------------------------------------------

insert into public.event_access_area_tables (table_name, area_key, resource_key) values
  ('event_partner_rides', 'registrations', 'events'),
  ('event_ride_bookings', 'registrations', 'events'),
  ('event_ride_booking_riders', 'registrations', 'events');

update public.event_access_areas
   set description = 'Registrations, their questions and options, carpools and the partner ride.'
 where key = 'registrations';

alter table public.event_partner_rides enable row level security;
alter table public.event_ride_bookings enable row level security;
alter table public.event_ride_booking_riders enable row level security;

-- The revoke comes first because a hosted project's default privileges hand
-- every new table to both roles (20260911010000, section 4).
revoke all on public.event_partner_rides, public.event_ride_bookings, public.event_ride_booking_riders
  from public, anon, authenticated;
grant select on public.event_partner_rides, public.event_ride_bookings, public.event_ride_booking_riders
  to authenticated;

create policy "event_partner_rides select" on public.event_partner_rides
  for select to authenticated
  using (
    tenant_id = (select public.current_tenant_id())
    and (public.has_permission('events', 'view') or event_id = any ((select public.event_access_ids('event_partner_rides', 'view'))::uuid[]))
  );

create policy "event_ride_bookings select" on public.event_ride_bookings
  for select to authenticated
  using (
    tenant_id = (select public.current_tenant_id())
    and (public.has_permission('events', 'view') or event_id = any ((select public.event_access_ids('event_ride_bookings', 'view'))::uuid[]))
  );

create policy "event_ride_booking_riders select" on public.event_ride_booking_riders
  for select to authenticated
  using (
    tenant_id = (select public.current_tenant_id())
    and (public.has_permission('events', 'view') or event_id = any ((select public.event_access_ids('event_ride_booking_riders', 'view'))::uuid[]))
  );

-- ---------------------------------------------------------------------------
-- 3. The tenant's ride payment methods
-- ---------------------------------------------------------------------------

create function public.tenant_ride_payment_methods(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select s.value
       from public.app_settings s
      where s.tenant_id = p_tenant_id
        and s.key = 'partner_rides.payment_methods'
        and jsonb_typeof(s.value) = 'array'),
    '[]'::jsonb
  );
$$;

revoke execute on function public.tenant_ride_payment_methods(uuid) from public, anon, authenticated;

create function public.ride_payment_methods()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.has_any_event_access('event_partner_rides', 'view')
      then public.tenant_ride_payment_methods((select public.current_tenant_id()))
  end;
$$;

comment on function public.ride_payment_methods() is
  'The current tenant''s partner_rides.payment_methods (#2003), an array of {key, label, handle, instructions}, or null without view access to any event''s ride.';

revoke execute on function public.ride_payment_methods() from public, anon;
grant execute on function public.ride_payment_methods() to authenticated;

create function public.set_ride_payment_methods(p_methods jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
  v_method jsonb;
  v_key text;
  v_keys text[] := '{}';
begin
  if not public.has_permission('events', 'manage') or v_tenant_id is null then
    raise exception 'PERMISSION_DENIED';
  end if;

  -- set_gear_request_settings()'s shape check.
  if p_methods is null or jsonb_typeof(p_methods) <> 'array' or jsonb_array_length(p_methods) > 6 then
    raise exception 'PAYMENT_METHODS_INVALID';
  end if;
  for v_method in select * from jsonb_array_elements(p_methods) loop
    if jsonb_typeof(v_method) <> 'object' then
      raise exception 'PAYMENT_METHODS_INVALID';
    end if;
    v_key := v_method ->> 'key';
    if v_key is null or v_key !~ '^[a-z0-9][a-z0-9_-]{0,49}$' or v_key = any(v_keys)
       or nullif(btrim(coalesce(v_method ->> 'label', '')), '') is null
       or length(v_method ->> 'label') > 60
       or length(coalesce(v_method ->> 'handle', '')) > 120
       or length(coalesce(v_method ->> 'instructions', '')) > 1000 then
      raise exception 'PAYMENT_METHODS_INVALID';
    end if;
    v_keys := array_append(v_keys, v_key);
  end loop;

  insert into public.app_settings (tenant_id, key, value, updated_by)
  values (v_tenant_id, 'partner_rides.payment_methods', p_methods, auth.uid())
  on conflict (tenant_id, key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = now();
end;
$$;

comment on function public.set_ride_payment_methods(jsonb) is
  'Writes the current tenant''s partner_rides.payment_methods (#2003), up to six {key, label, handle, instructions}. Gated on events: manage, since the setting lives with the feature.';

revoke execute on function public.set_ride_payment_methods(jsonb) from public, anon;
grant execute on function public.set_ride_payment_methods(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The ride's settings
-- ---------------------------------------------------------------------------

-- Gated on writing the event itself (the Details area), like every other
-- card's settings dialog (#1777), not on the Registrations area.
create function public.save_event_partner_ride(
  p_event_id uuid,
  p_company_name text,
  p_pickup_details text,
  p_return_details text,
  p_price_per_seat numeric,
  p_seats integer,
  p_payment_deadline timestamptz,
  p_payment_methods text[],
  p_waiver_url text,
  p_waiver_instructions text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := (select public.current_tenant_id());
  v_event record;
  v_company text := nullif(btrim(coalesce(p_company_name, '')), '');
  v_pickup text := nullif(btrim(coalesce(p_pickup_details, '')), '');
  v_return text := nullif(btrim(coalesce(p_return_details, '')), '');
  v_waiver_url text := nullif(btrim(coalesce(p_waiver_url, '')), '');
  v_waiver_text text := nullif(btrim(coalesce(p_waiver_instructions, '')), '');
  v_methods text[] := array(select distinct unnest(coalesce(p_payment_methods, '{}')) order by 1);
begin
  if not public.has_event_access(p_event_id, 'events', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;

  select e.partner_ride_enabled, e.starts_at
    into v_event
    from public.events e
   where e.id = p_event_id and e.tenant_id = v_tenant_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND';
  end if;
  if not v_event.partner_ride_enabled then
    raise exception 'RIDE_DISABLED';
  end if;

  if v_company is null then
    raise exception 'RIDE_COMPANY_REQUIRED';
  end if;
  if char_length(v_company) > 120
     or char_length(v_pickup) > 1000
     or char_length(v_return) > 1000
     or char_length(v_waiver_text) > 2000 then
    raise exception 'RIDE_TEXT_TOO_LONG';
  end if;
  if p_price_per_seat is null or p_price_per_seat <= 0
     or p_price_per_seat >= 100000000 or p_price_per_seat <> round(p_price_per_seat, 2) then
    raise exception 'RIDE_PRICE_INVALID';
  end if;
  if p_seats is null or p_seats not between 1 and 1000 then
    raise exception 'RIDE_SEATS_INVALID';
  end if;
  if p_payment_deadline > v_event.starts_at then
    raise exception 'RIDE_DEADLINE_AFTER_START';
  end if;
  if v_waiver_url is not null and not public.is_valid_giving_url(v_waiver_url) then
    raise exception 'RIDE_WAIVER_URL_INVALID';
  end if;
  if exists (
    select 1 from unnest(v_methods) as wanted(key)
     where not exists (
       select 1 from jsonb_array_elements(public.tenant_ride_payment_methods(v_tenant_id)) m
        where m ->> 'key' = wanted.key
     )
  ) then
    raise exception 'RIDE_PAYMENT_METHOD_INVALID';
  end if;

  insert into public.event_partner_rides (
    tenant_id, event_id, company_name, pickup_details, return_details,
    price_per_seat, seats, payment_deadline, payment_methods,
    waiver_url, waiver_instructions
  ) values (
    v_tenant_id, p_event_id, v_company, v_pickup, v_return,
    p_price_per_seat, p_seats, p_payment_deadline, v_methods,
    v_waiver_url, v_waiver_text
  )
  on conflict (tenant_id, event_id) do update
    set company_name = excluded.company_name,
        pickup_details = excluded.pickup_details,
        return_details = excluded.return_details,
        price_per_seat = excluded.price_per_seat,
        seats = excluded.seats,
        payment_deadline = excluded.payment_deadline,
        payment_methods = excluded.payment_methods,
        waiver_url = excluded.waiver_url,
        waiver_instructions = excluded.waiver_instructions;
end;
$$;

comment on function public.save_event_partner_ride(uuid, text, text, text, numeric, integer, timestamptz, text[], text, text) is
  'Saves an event''s partner ride (#2003). Requires managing the event''s details and its switch on (RIDE_DISABLED). Refuses a missing company, a price that is not a positive amount in cents, seats outside 1-1000, a deadline after the event starts, an unknown payment method and a waiver link that is not https. Existing bookings keep their price; lowering seats below what is held cancels nobody and only stops new requests.';

revoke execute on function public.save_event_partner_ride(uuid, text, text, text, numeric, integer, timestamptz, text[], text, text) from public, anon;
grant execute on function public.save_event_partner_ride(uuid, text, text, text, numeric, integer, timestamptz, text[], text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Requesting seats
-- ---------------------------------------------------------------------------

create function public.ride_seats_held(p_tenant_id uuid, p_event_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(b.seats), 0)::integer
    from public.event_ride_bookings b
    join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id
   where b.tenant_id = p_tenant_id
     and b.event_id = p_event_id
     and b.status <> 'cancelled'
     and not r.is_test;
$$;

revoke execute on function public.ride_seats_held(uuid, uuid) from public, anon, authenticated;

create function public.generate_ride_reference_code(p_tenant_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  -- No 0/O, 1/I/L: it is typed into a payment app's note by hand.
  v_chars constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
begin
  loop
    select 'RIDE-' || string_agg(substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1), '')
      into v_code
      from generate_series(1, 6);
    exit when not exists (
      select 1 from public.event_ride_bookings
       where tenant_id = p_tenant_id and reference_code = v_code
    );
  end loop;
  return v_code;
end;
$$;

revoke execute on function public.generate_ride_reference_code(uuid) from public, anon, authenticated;

create function public.create_ride_booking(
  p_tenant_id uuid,
  p_event_id uuid,
  p_registration_id uuid,
  p_seats integer,
  p_rider_names text[],
  p_payment_method text,
  p_enforce_deadline boolean default true
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event record;
  v_ride record;
  v_registration record;
  v_names text[] := array(
    select btrim(coalesce(n, '')) from unnest(coalesce(p_rider_names, '{}')) with ordinality as t(n, i) order by i
  );
  v_id uuid;
begin
  -- The lock capacity and option caps take. Everything below reads after it.
  select e.partner_ride_enabled, e.starts_at
    into v_event
    from public.events e
   where e.id = p_event_id and e.tenant_id = p_tenant_id
     for update;
  if not found then
    raise exception 'EVENT_NOT_FOUND';
  end if;

  select * into v_ride
    from public.event_partner_rides
   where event_id = p_event_id and tenant_id = p_tenant_id;
  if not found or not v_event.partner_ride_enabled then
    raise exception 'RIDE_NOT_OFFERED';
  end if;

  if p_enforce_deadline and now() > coalesce(v_ride.payment_deadline, v_event.starts_at) then
    raise exception 'RIDE_DEADLINE_PASSED';
  end if;

  select r.party_size, r.cancelled_at
    into v_registration
    from public.event_registrations r
   where r.id = p_registration_id
     and r.event_id = p_event_id
     and r.tenant_id = p_tenant_id;
  if not found then
    raise exception 'REGISTRANT_NOT_FOUND';
  end if;
  if v_registration.cancelled_at is not null then
    raise exception 'REGISTRANT_CANCELLED';
  end if;

  if p_seats is null or p_seats < 1 or p_seats > v_registration.party_size then
    raise exception 'RIDE_SEATS_INVALID';
  end if;
  if cardinality(v_names) <> p_seats
     or exists (select 1 from unnest(v_names) n where n = '' or char_length(n) > 120) then
    raise exception 'RIDE_RIDERS_INVALID';
  end if;

  if p_payment_method is null
     or not (p_payment_method = any (v_ride.payment_methods))
     or not exists (
       select 1 from jsonb_array_elements(public.tenant_ride_payment_methods(p_tenant_id)) m
        where m ->> 'key' = p_payment_method
     ) then
    raise exception 'RIDE_PAYMENT_METHOD_INVALID';
  end if;

  if exists (
    select 1 from public.event_ride_bookings b
     where b.registration_id = p_registration_id and b.status <> 'cancelled'
  ) then
    raise exception 'RIDE_ALREADY_BOOKED';
  end if;

  if public.ride_seats_held(p_tenant_id, p_event_id) + p_seats > v_ride.seats then
    raise exception 'RIDE_FULL';
  end if;

  insert into public.event_ride_bookings
    (tenant_id, event_id, registration_id, seats, unit_price, payment_method, reference_code)
  values
    (p_tenant_id, p_event_id, p_registration_id, p_seats, v_ride.price_per_seat,
     p_payment_method, public.generate_ride_reference_code(p_tenant_id))
  returning id into v_id;

  insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position, name)
  select p_tenant_id, p_event_id, v_id, t.i, t.n
    from unnest(v_names) with ordinality as t(n, i);

  return v_id;
end;
$$;

comment on function public.create_ride_booking(uuid, uuid, uuid, integer, text[], text, boolean) is
  'Holds seats on an event''s partner ride for one registration and returns the booking (#2003). Internal: callers decide who may ask. Locks the event row, so a caller that also inserts a registration must take that lock first. RIDE_NOT_OFFERED, RIDE_DEADLINE_PASSED (skipped with p_enforce_deadline false, for staff), REGISTRANT_NOT_FOUND, REGISTRANT_CANCELLED, RIDE_SEATS_INVALID (more than the party), RIDE_RIDERS_INVALID (one name per seat), RIDE_PAYMENT_METHOD_INVALID, RIDE_ALREADY_BOOKED, RIDE_FULL.';

revoke execute on function public.create_ride_booking(uuid, uuid, uuid, integer, text[], text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. A registrant's own booking
-- ---------------------------------------------------------------------------

-- The one place a waiver link leaves the staff tables, and only once confirmed.
create function public.ride_booking_card(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'status', b.status,
           'company_name', ride.company_name,
           'pickup_details', ride.pickup_details,
           'return_details', ride.return_details,
           'seats', b.seats,
           'unit_price', b.unit_price,
           'amount', b.seats * b.unit_price,
           'payment_deadline', coalesce(ride.payment_deadline, e.starts_at),
           'reference_code', b.reference_code,
           'payment_method', coalesce(
             (select m
                from jsonb_array_elements(public.tenant_ride_payment_methods(b.tenant_id)) m
               where m ->> 'key' = b.payment_method
               limit 1),
             -- Removed from the tenant's list since.
             jsonb_build_object('key', b.payment_method, 'label', b.payment_method)
           ),
           'riders', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'name', rider.name,
                      'waiver_completed', rider.waiver_completed_at is not null
                    ) order by rider.position), '[]'::jsonb)
               from public.event_ride_booking_riders rider
              where rider.booking_id = b.id
           ),
           'waiver_url', case when b.status = 'confirmed' then ride.waiver_url end,
           'waiver_instructions', case when b.status = 'confirmed' then ride.waiver_instructions end
         )
    from public.event_ride_bookings b
    join public.events e on e.id = b.event_id and e.tenant_id = b.tenant_id
    join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id
   where b.registration_id = p_registration_id
     and e.partner_ride_enabled
   order by (b.status = 'cancelled'), b.created_at desc
   limit 1;
$$;

comment on function public.ride_booking_card(uuid) is
  'What a registrant is shown of their own partner ride booking (#2003), the live one or else the latest cancelled; null without one or with the ride switched off. waiver_url and waiver_instructions are null unless it is confirmed. Internal: my_ride_booking() and ride_booking_by_token() decide whose it is.';

revoke execute on function public.ride_booking_card(uuid) from public, anon, authenticated;

create function public.my_ride_booking(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.ride_booking_card(r.id)
    from public.event_registrations r
   where r.id = p_registration_id
     and r.cancelled_at is null
     and r.person_id = public.my_constituent_person_id('events');
$$;

comment on function public.my_ride_booking(uuid) is
  'The signed-in caller''s own ride_booking_card() (#2003): null where the registration is not theirs or is cancelled.';

revoke execute on function public.my_ride_booking(uuid) from public, anon;
grant execute on function public.my_ride_booking(uuid) to authenticated;

create function public.ride_booking_by_token(p_token_hash text, p_ip_address inet)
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

  return public.ride_booking_card(v_request.registration_id);
end;
$$;

comment on function public.ride_booking_by_token(text, inet) is
  'The ride_booking_card() behind a live answers link (#2003), for registrants with no account. LINK_INVALID as get_registration_answer_request(); rate-limited per IP.';

revoke execute on function public.ride_booking_by_token(text, inet) from public;
grant execute on function public.ride_booking_by_token(text, inet) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Cancelling a registration releases its seats
-- ---------------------------------------------------------------------------

-- On every cancel path, since they all set cancelled_at. A confirmed booking
-- keeps confirmed_at, so a refund owed can be read off it (#2006). Undoing the
-- cancel does not restore the ride.
create function public.event_registrations_cancel_ride()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.event_ride_bookings
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = auth.uid()
   where registration_id = new.id
     and status <> 'cancelled';
  return null;
end;
$$;

create trigger event_registrations_cancel_ride
  after update of cancelled_at on public.event_registrations
  for each row
  when (old.cancelled_at is null and new.cancelled_at is not null)
  execute function public.event_registrations_cancel_ride();

-- ---------------------------------------------------------------------------
-- 8. Retention
-- ---------------------------------------------------------------------------

-- run_retention_purge(), rule C: an anonymized registration's riders lose
-- their names; seats, amounts and statuses stay. Patched from the live
-- definition, as 20261108120000 does, and refused if it no longer matches.
do $patch$
declare
  v_def text := pg_get_functiondef(
    'public.run_retention_purge(boolean, timestamptz, text, uuid)'::regprocedure);
  v_edit text[];
  v_edits constant text[][] := array[
    array[
      E'                  -- #1649\n                  or exists (select 1 from public.event_carpool_passengers p\n',
      E'                  -- #2003\n'
      '                  or exists (select 1 from public.event_ride_bookings b\n'
      '                              join public.event_ride_booking_riders rider on rider.booking_id = b.id\n'
      '                              where b.registration_id = r.id and rider.name is not null)\n'
    ],
    array[
      E'          -- #1649. Out of any carpool, as a passenger or a driver.',
      E'          -- #2003. The booking and its amount stay; who rode does not.\n'
      '          update public.event_ride_booking_riders rider\n'
      '             set name = null\n'
      '            from public.event_ride_bookings b\n'
      '           where b.id = rider.booking_id\n'
      '             and b.registration_id = any(v_ids);\n'
    ]
  ];
begin
  foreach v_edit slice 1 in array v_edits loop
    if (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) then
      raise exception '#2003: run_retention_purge no longer matches: %', v_edit[1];
    end if;
    v_def := replace(v_def, v_edit[1], v_edit[2] || v_edit[1]);
  end loop;
  execute v_def;
end
$patch$;
