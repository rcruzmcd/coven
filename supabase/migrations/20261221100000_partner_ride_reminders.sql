-- #2007 (part of #2002): staff remind registrants who haven't paid for their
-- partner ride, or whose riders still owe the company its waiver.
--
-- ONCE A DAY. `last_reminded_at` covers both groups, so somebody reminded to pay
-- this morning and confirmed at noon isn't reminded about the waiver the same
-- afternoon. claim_ride_reminders() stamps the bookings under their row locks
-- before anything is sent, so two staff pressing Send at once can't both
-- remind one person. It hands back the stamp it replaced: the sender puts that
-- back where nothing went, so a failed send doesn't use up the day.

alter table public.event_ride_bookings
  add column last_reminded_at timestamptz;

comment on column public.event_ride_bookings.last_reminded_at is
  'When staff last sent this booking''s registrant a payment or waiver reminder (#2007). Written before the send and put back if it fails. The event reminder (#1652) doesn''t set it.';

create function public.claim_ride_reminders(
  p_event_id uuid,
  p_booking_ids uuid[],
  p_group text,
  p_include_recent boolean
)
returns table (booking_id uuid, reminded_at timestamptz, previously_reminded_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := (select public.current_tenant_id());
  v_event record;
begin
  -- The role itself, not a per-event grant: these are emails staff choose to
  -- send, like every other one (docs/permissions.md).
  if not public.has_permission('events', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;
  if p_group is null or p_group not in ('payment', 'waiver') then
    raise exception 'RIDE_REMINDER_GROUP_INVALID';
  end if;

  select e.status, e.partner_ride_enabled,
         coalesce(e.ends_at, e.starts_at + interval '1 day') as over_at
    into v_event
    from public.events e
   where e.id = p_event_id and e.tenant_id = v_tenant_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND';
  end if;
  if not v_event.partner_ride_enabled then
    raise exception 'RIDE_NOT_OFFERED';
  end if;
  -- issue_registration_answer_link()'s expiry: past it there is no link to send.
  if v_event.status = 'cancelled' or v_event.over_at <= now() then
    raise exception 'RIDE_EVENT_OVER';
  end if;

  return query
    with due as (
      select b.id, b.last_reminded_at as previous
        from public.event_ride_bookings b
        join public.event_registrations r
          on r.id = b.registration_id and r.tenant_id = b.tenant_id
       where b.id = any (p_booking_ids)
         and b.event_id = p_event_id
         and b.tenant_id = v_tenant_id
         and r.cancelled_at is null
         and not r.is_test
         and nullif(btrim(coalesce(r.email, '')), '') is not null
         and case p_group
               when 'payment' then b.status = 'requested'
               else b.status = 'confirmed' and exists (
                 select 1 from public.event_ride_booking_riders rider
                  where rider.booking_id = b.id and rider.waiver_completed_at is null
               )
             end
         and (coalesce(p_include_recent, false)
              or b.last_reminded_at is null
              or b.last_reminded_at <= now() - interval '24 hours')
       order by b.id
         for update of b
    )
    update public.event_ride_bookings b
       set last_reminded_at = now()
      from due
     where b.id = due.id
    returning b.id, b.last_reminded_at, due.previous;
end;
$$;

comment on function public.claim_ride_reminders(uuid, uuid[], text, boolean) is
  'Stamps the given bookings as reminded and returns those it stamped, with the stamp each had before (#2007), at events: manage. Keeps only active registrations with an email that are in the group (payment: requested, nothing reported; waiver: confirmed, a rider not marked done) and, unless p_include_recent, not reminded in the last 24 hours. RIDE_NOT_OFFERED with the switch off, RIDE_EVENT_OVER once the event is cancelled or its registration links have expired.';

revoke execute on function public.claim_ride_reminders(uuid, uuid[], text, boolean) from public, anon;
grant execute on function public.claim_ride_reminders(uuid, uuid[], text, boolean) to authenticated;
