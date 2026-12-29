-- #2005 (part of #2002): staff confirm partner ride payments, send the
-- company's waiver, and track who has done it. #2003 holds the tables and the
-- rules, #2004 the registrant's side; refunds are #2006.
--
-- Every write is one function, gated on managing the event's Registrations
-- area (has_event_access(), as the carpool board's are) and refused with the
-- ride switched off.
--
-- CONFIRMING TWICE SENDS ONE EMAIL. confirm_ride_booking() moves the booking
-- under its row lock and says whether this call is the one that moved it; only
-- that caller sends. `instructions_sent_at` is stamped once the email has
-- gone, so a failed send leaves a confirmed booking that offers Resend, and
-- confirming again after an undo doesn't mail the waiver a second time.

alter table public.event_ride_bookings
  add column instructions_sent_at timestamptz;

comment on column public.event_ride_bookings.instructions_sent_at is
  'When the company''s waiver link and instructions were last emailed (#2005). Null on a confirmed booking means they never went: email off, no address, or a failed send. Kept when a confirmation is undone, since the email can''t be.';

-- The booking, locked, once the caller may change it.
create function public.ride_booking_for_staff(p_booking_id uuid)
returns public.event_ride_bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings;
begin
  select * into v_booking
    from public.event_ride_bookings
   where id = p_booking_id
     and tenant_id = (select public.current_tenant_id());
  -- One answer for "not yours" and "not there" would hide a real denial from
  -- staff; anybody without the permission learns nothing either way.
  if not found then
    if public.has_permission('events', 'manage') then
      raise exception 'RIDE_BOOKING_NOT_FOUND';
    end if;
    raise exception 'PERMISSION_DENIED';
  end if;
  if not public.has_event_access(v_booking.event_id, 'event_ride_bookings', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;
  if not exists (
    select 1 from public.events e
     where e.id = v_booking.event_id
       and e.tenant_id = v_booking.tenant_id
       and e.partner_ride_enabled
  ) then
    raise exception 'RIDE_NOT_OFFERED';
  end if;

  select * into v_booking
    from public.event_ride_bookings
   where id = p_booking_id
     for update;
  return v_booking;
end;
$$;

comment on function public.ride_booking_for_staff(uuid) is
  'A partner ride booking, row-locked, for the staff writes (#2005). PERMISSION_DENIED without managing the event''s Registrations area, RIDE_BOOKING_NOT_FOUND, RIDE_NOT_OFFERED with the switch off. Internal.';

revoke execute on function public.ride_booking_for_staff(uuid) from public, anon, authenticated;

create function public.confirm_ride_booking(p_booking_id uuid)
returns table (newly_confirmed boolean, instructions_sent_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings := public.ride_booking_for_staff(p_booking_id);
begin
  if v_booking.status = 'cancelled' then
    raise exception 'RIDE_CANCELLED';
  end if;
  if v_booking.status <> 'confirmed' then
    update public.event_ride_bookings b
       set status = 'confirmed',
           confirmed_at = now(),
           confirmed_by = auth.uid()
     where b.id = p_booking_id;
  end if;
  return query select v_booking.status <> 'confirmed', v_booking.instructions_sent_at;
end;
$$;

comment on function public.confirm_ride_booking(uuid) is
  'Staff confirming a ride payment arrived (#2005), from requested or payment_reported, recording who and when. newly_confirmed is true for the one call that moved it, and only that caller emails the waiver; confirming again changes nothing. RIDE_CANCELLED for a released booking.';

create function public.undo_ride_confirmation(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings := public.ride_booking_for_staff(p_booking_id);
begin
  if v_booking.status <> 'confirmed' then
    raise exception 'RIDE_NOT_CONFIRMED';
  end if;
  update public.event_ride_bookings b
     set status = case when b.payment_reported_at is null then 'requested' else 'payment_reported' end,
         confirmed_at = null,
         confirmed_by = null
   where b.id = p_booking_id;
end;
$$;

comment on function public.undo_ride_confirmation(uuid) is
  'Takes back a confirmed ride payment (#2005): the booking returns to payment_reported, or requested where the registrant never said they had paid. Its seats stay held and any waiver marks are kept. RIDE_NOT_CONFIRMED otherwise.';

create function public.release_ride_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings := public.ride_booking_for_staff(p_booking_id);
begin
  if v_booking.status = 'confirmed' then
    raise exception 'RIDE_CONFIRMED';
  end if;
  -- Already released, by staff or by the registrant: nothing left to do.
  if v_booking.status = 'cancelled' then
    return;
  end if;
  update public.event_ride_bookings b
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = auth.uid()
   where b.id = p_booking_id;
end;
$$;

comment on function public.release_ride_booking(uuid) is
  'Staff releasing the seats of a booking whose payment isn''t confirmed (#2005). They are free at once; the event registration is untouched. RIDE_CONFIRMED once paid, since that owes a refund (#2006).';

create function public.set_ride_rider_waiver(p_rider_id uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings;
begin
  if p_done is null then
    raise exception 'RIDE_WAIVER_REQUIRED';
  end if;
  -- A null booking id answers as an unknown booking does.
  v_booking := public.ride_booking_for_staff((
    select rider.booking_id from public.event_ride_booking_riders rider where rider.id = p_rider_id
  ));
  if v_booking.status <> 'confirmed' then
    raise exception 'RIDE_NOT_CONFIRMED';
  end if;
  -- Marking somebody already marked keeps the first date and name.
  update public.event_ride_booking_riders rider
     set waiver_completed_at = case when p_done then coalesce(rider.waiver_completed_at, now()) end,
         waiver_marked_by = case
           when not p_done then null
           when rider.waiver_completed_at is null then auth.uid()
           else rider.waiver_marked_by
         end
   where rider.id = p_rider_id;
end;
$$;

comment on function public.set_ride_rider_waiver(uuid, boolean) is
  'Staff''s note that one rider has (or hasn''t) completed the company''s waiver (#2005), with who and when. Not an acceptance. RIDE_NOT_CONFIRMED before the payment is.';

create function public.add_ride_booking(
  p_event_id uuid,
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
  v_tenant_id uuid := (select public.current_tenant_id());
begin
  if not public.has_event_access(p_event_id, 'event_ride_bookings', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;

  -- request_registrant_ride()'s lock order, for its reasons.
  perform 1 from public.events
   where id = p_event_id and tenant_id = v_tenant_id
     for update;
  perform 1 from public.event_registrations
   where id = p_registration_id and event_id = p_event_id and tenant_id = v_tenant_id
     and not is_test
     for update;
  -- #1764. A test registration is not somebody who can ride.
  if not found then
    raise exception 'REGISTRANT_NOT_FOUND';
  end if;

  return public.create_ride_booking(
    v_tenant_id, p_event_id, p_registration_id, p_seats, p_rider_names, p_payment_method, false
  );
end;
$$;

comment on function public.add_ride_booking(uuid, uuid, integer, text[], text) is
  'Staff booking ride seats for a registrant who asked in person (#2005); returns the booking. create_ride_booking()''s rules and refusals, except the payment deadline, which staff may pass.';

-- event_carpool_markers()' shape.
create function public.event_ride_markers(p_event_id uuid)
returns table (user_id uuid, name text)
language sql
stable
security definer
set search_path = public
as $$
  select marker.id,
         coalesce(
           (select coalesce(pe.preferred_name, pe.name)
              from public.people pe
             where pe.auth_user_id = marker.id
               and pe.tenant_id = (select public.current_tenant_id())
             limit 1),
           (select coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name')
              from auth.users u
             where u.id = marker.id)
         )
    from (
      select b.confirmed_by as id
        from public.event_ride_bookings b
       where b.event_id = p_event_id and b.tenant_id = (select public.current_tenant_id())
      union
      select rider.waiver_marked_by
        from public.event_ride_booking_riders rider
       where rider.event_id = p_event_id and rider.tenant_id = (select public.current_tenant_id())
    ) marker
   where marker.id is not null
     and public.has_event_access(p_event_id, 'event_ride_bookings', 'view');
$$;

comment on function public.event_ride_markers(uuid) is
  'The display name of each staff member who confirmed a ride payment or marked a waiver done on this event (#2005). Answers only a reader of the event''s Registrations area, in their own tenant.';

revoke execute on function
  public.confirm_ride_booking(uuid),
  public.undo_ride_confirmation(uuid),
  public.release_ride_booking(uuid),
  public.set_ride_rider_waiver(uuid, boolean),
  public.add_ride_booking(uuid, uuid, integer, text[], text),
  public.event_ride_markers(uuid)
  from public, anon;
grant execute on function
  public.confirm_ride_booking(uuid),
  public.undo_ride_confirmation(uuid),
  public.release_ride_booking(uuid),
  public.set_ride_rider_waiver(uuid, boolean),
  public.add_ride_booking(uuid, uuid, integer, text[], text),
  public.event_ride_markers(uuid)
  to authenticated;
