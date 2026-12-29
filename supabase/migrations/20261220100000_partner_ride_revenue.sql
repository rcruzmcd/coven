-- #2006 (part of #2002): confirmed partner ride payments count as the event's
-- revenue, and a paid ride that is cancelled is tracked until it is settled.
--
-- INCOME IS DERIVED. ride_income_rows() reads it off the bookings; nothing is
-- written to event_revenue, which would be a second copy. A confirmed payment
-- is one positive line at confirmed_at. A refund is a separate negative line
-- at refunded_at rather than the payment disappearing, so a month already
-- closed keeps its total. Both are instants, bucketed into the tenant's own
-- days like sales. Undoing a confirmation does remove its line: that payment
-- never arrived. The event's switch doesn't matter here -- money taken stays
-- counted with the ride switched off. Test registrations count for nothing.
--
-- REFUND DUE is a cancelled booking with confirmed_at and neither refunded_at
-- nor refund_kept_at. It still counts as income, as does one marked kept.

-- ---------------------------------------------------------------------------
-- 1. Keeping a payment instead of refunding it
-- ---------------------------------------------------------------------------

alter table public.event_ride_bookings
  add column refund_kept_at timestamptz,
  add column refund_kept_by uuid references auth.users (id) on delete set null,
  drop constraint event_ride_bookings_refund_scope,
  add constraint event_ride_bookings_refund_scope check (
    (refunded_at is null and refund_kept_at is null)
    or (status = 'cancelled' and confirmed_at is not null
        and (refunded_at is null or refund_kept_at is null))
  );

comment on column public.event_ride_bookings.refund_kept_at is
  'When staff decided a cancelled, paid booking won''t be refunded (#2006). It stays income. Never set together with refunded_at; with neither, the refund is due.';

-- ---------------------------------------------------------------------------
-- 2. Staff: cancel a paid ride, and settle its refund
-- ---------------------------------------------------------------------------

-- Apart from release_ride_booking(), so releasing a booking somebody else has
-- just confirmed is still refused rather than quietly owing a refund.
create function public.cancel_paid_ride_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings := public.ride_booking_for_staff(p_booking_id);
begin
  if v_booking.status = 'cancelled' then
    return;
  end if;
  if v_booking.status <> 'confirmed' then
    raise exception 'RIDE_NOT_CONFIRMED';
  end if;
  update public.event_ride_bookings b
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = auth.uid()
   where b.id = p_booking_id;
end;
$$;

comment on function public.cancel_paid_ride_booking(uuid) is
  'Staff cancelling a ride whose payment is confirmed (#2006). Its seats are free at once and its refund is due; the event registration is untouched. RIDE_NOT_CONFIRMED before the payment is, which release_ride_booking() handles.';

create function public.set_ride_refund(p_booking_id uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.event_ride_bookings := public.ride_booking_for_staff(p_booking_id);
  v_current text;
begin
  if p_outcome is null or p_outcome not in ('due', 'refunded', 'kept') then
    raise exception 'RIDE_REFUND_INVALID';
  end if;
  if v_booking.status <> 'cancelled' or v_booking.confirmed_at is null then
    raise exception 'RIDE_NO_REFUND';
  end if;

  v_current := case
    when v_booking.refunded_at is not null then 'refunded'
    when v_booking.refund_kept_at is not null then 'kept'
    else 'due'
  end;
  -- Repeating an answer keeps its first date, which is the reporting date.
  if v_current = p_outcome then
    return;
  end if;
  -- Changing one means undoing it first, so two people can't cross.
  if v_current <> 'due' and p_outcome <> 'due' then
    raise exception 'RIDE_REFUND_SETTLED';
  end if;

  update public.event_ride_bookings b
     set refunded_at = case when p_outcome = 'refunded' then now() end,
         refunded_by = case when p_outcome = 'refunded' then auth.uid() end,
         refund_kept_at = case when p_outcome = 'kept' then now() end,
         refund_kept_by = case when p_outcome = 'kept' then auth.uid() end
   where b.id = p_booking_id;
end;
$$;

comment on function public.set_ride_refund(uuid, text) is
  'Settles the refund on a cancelled, paid ride (#2006): refunded, kept (the organization isn''t refunding), or due to take either back. Record-only. RIDE_NO_REFUND where nothing was paid or the ride isn''t cancelled, RIDE_REFUND_SETTLED when it is already settled the other way.';

-- #2005's, plus whoever settled a refund.
create or replace function public.event_ride_markers(p_event_id uuid)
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
      select who.id
        from public.event_ride_bookings b
       cross join lateral (values (b.confirmed_by), (b.refunded_by), (b.refund_kept_by)) as who(id)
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
  'The display name of each staff member who confirmed a ride payment, settled a refund or marked a waiver done on this event (#2005, #2006). Answers only a reader of the event''s Registrations area, in their own tenant.';

-- ---------------------------------------------------------------------------
-- 3. Ride income
-- ---------------------------------------------------------------------------

-- The one definition. The Revenue card, the event's Results and the finance
-- rollup all read it, so they can't disagree.
create function public.ride_income_rows(p_tenant_id uuid, p_event_id uuid default null)
returns table (booking_id uuid, event_id uuid, occurred_at timestamptz, amount numeric)
language sql
stable
security definer
set search_path = public
as $$
  select b.id, b.event_id, line.occurred_at, line.amount
    from public.event_ride_bookings b
    join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id
   cross join lateral (values
     (b.confirmed_at, b.seats * b.unit_price),
     (b.refunded_at, -(b.seats * b.unit_price))
   ) as line(occurred_at, amount)
   where b.tenant_id = p_tenant_id
     and (p_event_id is null or b.event_id = p_event_id)
     and line.occurred_at is not null
     and not r.is_test;
$$;

comment on function public.ride_income_rows(uuid, uuid) is
  'Partner ride income (#2006), for one event or the whole tenant: a positive line when a payment was confirmed and a negative one when it was refunded. Holds no names. Internal: callers check who may read money.';

revoke execute on function public.ride_income_rows(uuid, uuid) from public, anon, authenticated;

create function public.event_ride_income(p_event_id uuid)
returns table (total numeric, payments integer, refunds_due integer, refunds_due_amount numeric)
language sql
stable
security definer
set search_path = public
as $$
  select income.total, income.payments, due.bookings, due.amount
    from (
      select coalesce(sum(line.amount), 0) as total,
             (count(*) filter (where line.amount > 0))::integer as payments
        from public.ride_income_rows((select public.current_tenant_id()), p_event_id) line
    ) income
   cross join (
      select count(*)::integer as bookings,
             coalesce(sum(b.seats * b.unit_price), 0) as amount
        from public.event_ride_bookings b
        join public.event_registrations r on r.id = b.registration_id and r.tenant_id = b.tenant_id
       where b.tenant_id = (select public.current_tenant_id())
         and b.event_id = p_event_id
         and b.status = 'cancelled'
         and b.confirmed_at is not null
         and b.refunded_at is null
         and b.refund_kept_at is null
         and not r.is_test
    ) due
   where p_event_id is not null
     and public.has_event_access(p_event_id, 'event_revenue', 'view');
$$;

comment on function public.event_ride_income(uuid) is
  'The Revenue card''s Partner ride line (#2006): income net of refunds, how many payments were confirmed, and the refunds still due, which the total includes. No row without reading the event''s revenue. Totals only, since a finance reader may not read registrations.';

revoke execute on function
  public.cancel_paid_ride_booking(uuid),
  public.set_ride_refund(uuid, text),
  public.event_ride_income(uuid)
  from public, anon;
grant execute on function
  public.cancel_paid_ride_booking(uuid),
  public.set_ride_refund(uuid, text),
  public.event_ride_income(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The two rollups gain a `partner_ride` key
-- ---------------------------------------------------------------------------

-- Patched from the live definitions, as 20261217100000 does, and refused if
-- either no longer matches.
do $patch$
declare
  v_def text;
  v_edit text[];
  v_edits constant text[][] := array[
    array[
      'public.get_finance_report_data(date, date)',
      E'    -- #1576: giveaway ticket sales are money taken for raffle tickets and\n',
      E'    -- #2006. Payments confirmed and refunds made in the period, each on its\n'
      '    -- own day; a refund is negative.\n'
      '    ''partner_ride'', coalesce((\n'
      '      select jsonb_agg(jsonb_build_object(\n'
      '        ''amount'', line.amount,\n'
      '        ''event_id'', line.event_id,\n'
      '        ''event_name'', evt.name\n'
      '      ) order by line.occurred_at, line.booking_id, line.amount)\n'
      '      from public.ride_income_rows(v_tenant_id) line\n'
      '      left join public.events evt on evt.id = line.event_id\n'
      '      where line.occurred_at >= (p_from::timestamp at time zone v_zone)\n'
      '        and line.occurred_at < ((p_to + 1)::timestamp at time zone v_zone)\n'
      '    ), ''[]''::jsonb),\n'
    ],
    array[
      'public.event_report_rows(uuid, boolean, boolean, boolean)',
      E'      ''giveaway_ticket_sales'', coalesce((\n',
      E'      -- #2006\n'
      '      ''partner_ride'', coalesce((\n'
      '        select jsonb_agg(jsonb_build_object(''amount'', line.amount)\n'
      '          order by line.occurred_at, line.booking_id, line.amount)\n'
      '        from public.events evt\n'
      '        cross join lateral public.ride_income_rows(evt.tenant_id, evt.id) line\n'
      '        where evt.id = p_event_id\n'
      '      ), ''[]''::jsonb),\n'
    ]
  ];
begin
  foreach v_edit slice 1 in array v_edits loop
    v_def := pg_get_functiondef(v_edit[1]::regprocedure);
    if (length(v_def) - length(replace(v_def, v_edit[2], ''))) <> length(v_edit[2]) then
      raise exception '#2006: % no longer matches', v_edit[1];
    end if;
    execute replace(v_def, v_edit[2], v_edit[3] || v_edit[2]);
  end loop;
end
$patch$;
