-- upsert_giveaway_winner: record which person won (giveaway_winners.winner_person_id)
--
-- The column has existed since 20260904100000, and the inventory branch of this
-- function already copies it onto the 'distributed' movement as
-- recipient_person_id -- but no caller could ever set it, so every winner was
-- free text and every awarded prize's movement had no recipient. Adds an
-- optional p_winner_person_id, checked against the caller's tenant; NULL keeps
-- the free-text winner (somebody not in People) and clears a previous link.
--
-- A new parameter is a new signature, so the old one is dropped rather than
-- left beside it as an overload PostgREST would have to choose between.

drop function if exists public.upsert_giveaway_winner(uuid, text, text, text, date, text);

create function public.upsert_giveaway_winner(p_prize_id uuid, p_winner_name text, p_winner_contact text DEFAULT NULL::text, p_distribution_status text DEFAULT 'pending'::text, p_distributed_at date DEFAULT NULL::date, p_notes text DEFAULT NULL::text, p_winner_person_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tenant_id uuid := (select public.current_tenant_id());
  v_event_id uuid;
  v_item_id uuid;
  v_item_status text;
  v_winner_id uuid;
  v_winner_person_id uuid;
begin
  if not public.has_event_access((select g.event_id from public.giveaway_prizes p join public.giveaways g on g.id = p.giveaway_id where p.id = p_prize_id), 'giveaway_winners', 'manage') then
    raise exception 'Not authorized to manage this giveaway';
  end if;

  select g.event_id, gp.source_inventory_item_id
  into v_event_id, v_item_id
  from public.giveaway_prizes gp
  join public.giveaways g on g.id = gp.giveaway_id
  where gp.id = p_prize_id
    and gp.tenant_id = v_tenant_id;

  if not found then
    raise exception 'PRIZE_NOT_FOUND';
  end if;

  -- SECURITY DEFINER bypasses the people RLS, so the tenant check is ours.
  if p_winner_person_id is not null and not exists (
    select 1 from public.people
     where id = p_winner_person_id
       and tenant_id = v_tenant_id
  ) then
    raise exception 'No such person';
  end if;

  insert into public.giveaway_winners
    (tenant_id, giveaway_prize_id, winner_name, winner_contact,
     winner_person_id, distribution_status, distributed_at, notes)
  values
    (v_tenant_id, p_prize_id, p_winner_name, p_winner_contact,
     p_winner_person_id, coalesce(p_distribution_status, 'pending'),
     p_distributed_at, p_notes)
  on conflict (giveaway_prize_id) do update
  set winner_name = excluded.winner_name,
      winner_contact = excluded.winner_contact,
      winner_person_id = excluded.winner_person_id,
      distribution_status = excluded.distribution_status,
      distributed_at = excluded.distributed_at,
      notes = excluded.notes
  returning id, winner_person_id into v_winner_id, v_winner_person_id;

  if v_item_id is null then
    return v_winner_id;
  end if;

  select status into v_item_status
  from public.inventory_items
  where id = v_item_id
    and tenant_id = v_tenant_id
  for update;

  if not found then
    return v_winner_id;
  end if;

  if p_distribution_status = 'distributed' and v_item_status = 'reserved' then
    insert into public.inventory_movements
      (tenant_id, inventory_item_id, movement_type, quantity, occurred_at,
       reason, event_id, recipient_person_id)
    values
      (v_tenant_id, v_item_id, 'distributed', 1,
       coalesce((p_distributed_at + time '12:00') at time zone 'UTC', now()),
       'Giveaway prize awarded',
       v_event_id, v_winner_person_id);

    update public.inventory_items
    set status = 'distributed'
    where id = v_item_id
      and tenant_id = v_tenant_id;

  elsif p_distribution_status is distinct from 'distributed'
    and v_item_status = 'distributed' then
    insert into public.inventory_movements
      (tenant_id, inventory_item_id, movement_type, quantity, reason, event_id)
    values
      (v_tenant_id, v_item_id, 'corrected', 1,
       'Giveaway prize distribution reversed', v_event_id);

    update public.inventory_items
    set status = 'reserved'
    where id = v_item_id
      and tenant_id = v_tenant_id;
  end if;

  return v_winner_id;
end;
$function$;

grant execute on function public.upsert_giveaway_winner(uuid, text, text, text, date, text, uuid) to authenticated;
