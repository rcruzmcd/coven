-- Seats for somebody who paid before the event had a partner ride.
--
-- Staff know who they are and that they paid, not each rider's phone or stop,
-- and every one of those was required. Staff can now hold the seats without
-- them (p_details_later) and with the payment already confirmed (p_paid), and
-- email the registrant their own link to fill the details in. Saving them is
-- what sends each rider the organization's waiver (#2015).
--
-- The riders are left wholly blank, not guessed from the registration: a rider
-- with a name and an email is sent a waiver link at once, and whoever
-- registered may not have given their full name, or be the one riding.

-- 20261231100000's helper.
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
      raise exception 'ride details later: expected one % in %', p_edits[i][1], p_name;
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

select pg_temp.patch_function('create_ride_booking', array[
  array['p_riders jsonb DEFAULT NULL::jsonb)', 'p_riders jsonb DEFAULT NULL::jsonb, p_details_later boolean DEFAULT false)'],
  array[
    E'  if p_riders is null and jsonb_array_length(v_ride.stops) > 0 then\n',
    E'  if p_riders is null and not p_details_later and jsonb_array_length(v_ride.stops) > 0 then\n'
  ],
  array[
    E'  elsif cardinality(v_names) <> p_seats\n',
    E'  elsif p_details_later then\n'
    '    null;\n'
    '  elsif cardinality(v_names) <> p_seats\n'
  ],
  array[
    E'  insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position, name)\n',
    E'  if p_details_later then\n'
    '    insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position)\n'
    '    select p_tenant_id, p_event_id, v_id, i from generate_series(1, p_seats) i;\n'
    '    return v_id;\n'
    '  end if;\n\n'
    '  insert into public.event_ride_booking_riders (tenant_id, event_id, booking_id, position, name)\n'
  ]
], 'With p_details_later and no p_riders, each seat gets a blank rider to be filled in afterwards, stops or not. For staff only: no registrant''s path passes it.');

select pg_temp.patch_function('add_ride_booking', array[
  array[
    'p_riders jsonb DEFAULT NULL::jsonb)',
    'p_riders jsonb DEFAULT NULL::jsonb, p_details_later boolean DEFAULT false, p_paid boolean DEFAULT false)'
  ],
  array[
    E'  v_tenant_id uuid := (select public.current_tenant_id());\n',
    E'  v_tenant_id uuid := (select public.current_tenant_id());\n  v_id uuid;\n'
  ],
  array['return public.create_ride_booking(', 'v_id := public.create_ride_booking('],
  array[
    E'p_payment_method, false, p_riders\n  );\n',
    E'p_payment_method, false, p_riders, p_details_later\n  );\n'
    '  if p_paid then\n'
    '    perform public.confirm_ride_booking(v_id);\n'
    '  end if;\n'
    '  return v_id;\n'
  ]
], 'p_details_later holds the seats with blank riders, for the registrant to fill in. p_paid confirms the payment in the same transaction, as confirm_ride_booking() does.');

-- A third group to remind: whoever still owes a rider's details, paid or not.
-- They can't fill them in once the event starts (RIDE_STARTED).
select pg_temp.patch_function('claim_ride_reminders', array[
  array['not in (''payment'', ''waiver'')', 'not in (''payment'', ''waiver'', ''details'')'],
  array[
    E'  select e.status, e.partner_ride_enabled,\n',
    E'  select e.status, e.partner_ride_enabled, e.starts_at,\n'
  ],
  array[
    E'               when ''payment'' then b.status = ''requested''\n',
    E'               when ''payment'' then b.status = ''requested''\n'
    '               when ''details'' then b.status <> ''cancelled'' and now() < v_event.starts_at and exists (\n'
    '                 select 1 from public.event_ride_booking_riders rider\n'
    '                   join public.event_partner_rides ride on ride.event_id = b.event_id and ride.tenant_id = b.tenant_id\n'
    '                  where rider.booking_id = b.id\n'
    '                    and (num_nulls(rider.name, rider.email, rider.phone) > 0\n'
    '                         or (jsonb_array_length(ride.stops) > 0 and not exists (\n'
    '                               select 1 from jsonb_array_elements(ride.stops) s\n'
    '                                where s ->> ''key'' = rider.stop_key\n'
    '                             )))\n'
    '               )\n'
  ]
], 'The details group is any live booking, before the event starts, with a rider missing a name, email, phone or stop.');
