-- The "Add prize" picker only offered inventory items whose donation was
-- attributed to the event (donations.event_id). Most in-kind stock is
-- received without an event, so a prize could not be linked to an item
-- already sitting in inventory, and with nothing to offer the form hid the
-- picker altogether.
--
-- Now offered, besides the event's own donations:
--   * every inventory item at status 'available' in the tenant, for a caller
--     who can view inventory. The event's giveaway_prizes:manage grant alone
--     (event coordinators) still sees only the event's donations -- it says
--     nothing about the rest of the organization's stock or its donors.
--   * nothing that reserve_inventory_item_for_giveaway would refuse: an item
--     not 'available' is left out, except the one the edited prize already
--     holds (it is 'reserved' by that very link).
--
-- 'fromEvent' lets the form list the event's own donations first.

create or replace function public.list_available_giveaway_sources(
  p_event_id uuid,
  p_include_prize_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_result jsonb;
  v_tenant_id uuid := public.current_tenant_id();
  v_all_inventory boolean;
  v_own_item_id uuid;
begin
  if not public.has_event_access(p_event_id, 'giveaway_prizes', 'manage') then
    raise exception 'Not authorized to view available donations';
  end if;

  v_all_inventory := public.has_permission('inventory', 'view')
    and exists (
      select 1 from public.events e
      where e.id = p_event_id and e.tenant_id = v_tenant_id
    );

  select gp.source_inventory_item_id into v_own_item_id
  from public.giveaway_prizes gp
  where gp.id = p_include_prize_id
    and gp.tenant_id = v_tenant_id;

  select jsonb_build_object(
    'inventoryItems', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ii.id,
        'description', ii.description,
        'face_value', ii.face_value,
        'fromEvent', d.event_id is not distinct from p_event_id,
        'donor', case when p.id is null then null else
          jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'phone', p.phone)
        end
      ) order by (d.event_id is not distinct from p_event_id) desc, ii.description, ii.id)
      from public.inventory_items ii
      join public.donations d on d.id = ii.donation_id
      left join public.people p on p.id = d.donor_id
      where d.tenant_id = v_tenant_id
        and (d.event_id = p_event_id or v_all_inventory)
        and (ii.status = 'available' or ii.id = v_own_item_id)
        and not exists (
          select 1 from public.giveaway_prizes gp
          where gp.source_inventory_item_id = ii.id
            and (p_include_prize_id is null or gp.id <> p_include_prize_id)
        )
    ), '[]'::jsonb),
    'monetaryDonations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', md.id,
        'amount', md.amount,
        'donor', case when p.id is null then null else
          jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'phone', p.phone)
        end
      ))
      from public.monetary_donations md
      left join public.people p on p.id = md.donor_id
      where md.event_id = p_event_id
        and md.tenant_id = v_tenant_id
        and not exists (
          select 1 from public.giveaway_prizes gp
          where gp.source_monetary_donation_id = md.id
            and (p_include_prize_id is null or gp.id <> p_include_prize_id)
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;
