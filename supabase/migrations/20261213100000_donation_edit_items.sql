-- Add and remove items on a saved donation, saved atomically (#1976).
--
-- Until now a donation's items were fixed once it was recorded, and the edit
-- sheet saved the donation and then each item in separate requests, so a
-- failure partway left it half-saved. update_donation_with_items applies the
-- donation's own fields and every item edit, addition and removal in one
-- transaction.
--
-- Removing an item (decided on the ticket):
--   * Soft: the item's status becomes 'removed' and a 'corrected' movement
--     carries the reason. The audit log has the status change. Every item
--     has a 'received' movement already, so it could not be deleted anyway.
--   * Only an 'available' item nothing else points at can be removed: not one
--     reserved, distributed or checked out, on a distribution draft, a
--     giveaway prize, a sponsorship or a social post. Those are undone first.
--   * Its label code is released for reuse (an asset tag goes back to being
--     an unused label, a numbered code becomes free), with 'removed' as the
--     reason in the code's history. Barcode and NFC rows go with the item.
--   * Its giveaway ticket grants are voided; the caller shows the new totals.
--   * The last item can't be removed, and a sponsorship's in-kind mirror
--     donation can't gain or lose items here (its sponsor owns them).
--
-- A removed item is gone from the portal: RLS hides it and its movements, so
-- every list, total and embed that reads through PostgREST drops it without
-- a change of its own. The two security-definer readers that total items
-- regardless of status, get_finance_report_data and my_giving_history, are
-- recreated below with the filter added; every other definer reader already
-- keeps to 'available' items or reaches items only through links a removable
-- item cannot have.
--
-- An added item is created exactly as intake creates one: the item loop of
-- create_donation_with_items moves into add_donation_item, which both RPCs
-- now call.

-- ---------------------------------------------------------------------------
-- 1. The 'removed' status and release reason
-- ---------------------------------------------------------------------------

alter table public.inventory_items drop constraint inventory_items_status_check;
alter table public.inventory_items add constraint inventory_items_status_check
  check (status in ('available', 'reserved', 'distributed', 'damaged', 'lost', 'retired', 'other', 'removed'));

alter table public.inventory_item_tag_assignments
  drop constraint inventory_item_tag_assignments_release_reason_check,
  add constraint inventory_item_tag_assignments_release_reason_check
    check (release_reason in (
      'distributed', 'retired', 'lost', 'moved', 'replaced', 'unassigned',
      'code_retired', 'removed'
    ));

-- ---------------------------------------------------------------------------
-- 2. A removed item is hidden, and only update_donation_with_items removes one
-- ---------------------------------------------------------------------------

-- Each restrictive policy repeats the tenant predicate: it adds nothing to the
-- permissive policies' isolation, but tenant_isolation_gaps() requires every
-- policy on a tenant table to name tenant_id.

create policy "inventory_items hide removed" on public.inventory_items
  as restrictive for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and status <> 'removed');

create policy "inventory_items insert not removed" on public.inventory_items
  as restrictive for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and status <> 'removed');

create policy "inventory_items update not removed" on public.inventory_items
  as restrictive for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and status <> 'removed')
  with check (tenant_id = (select public.current_tenant_id()) and status <> 'removed');

-- Security definer so the movements policy can ask without the caller's own
-- item policy deciding the answer (a reader of movements may not read items).
create function public.inventory_item_is_removed(p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.inventory_items
     where id = p_item_id and status = 'removed'
  );
$$;

revoke execute on function public.inventory_item_is_removed(uuid) from public, anon;
grant execute on function public.inventory_item_is_removed(uuid) to authenticated;

create policy "inventory_movements hide removed items" on public.inventory_movements
  as restrictive for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and not public.inventory_item_is_removed(inventory_item_id));

-- ---------------------------------------------------------------------------
-- 3. One item, created the way intake creates it
-- ---------------------------------------------------------------------------

-- The body of create_donation_with_items' item loop (20261012100000),
-- unchanged but for the movement's reason. Internal: security definer with no
-- permission check of its own, so execute is not granted to anyone; both
-- callers authorize first.
create function public.add_donation_item(
  p_donation_id uuid,
  p_item jsonb,
  p_giveaway_id uuid,
  p_received_reason text,
  out item_id uuid,
  out asset_tag text,
  out untiered boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
  v_numbered_only boolean;
  v_category_id uuid;
  v_asset_tag text;
  v_barcode text;
  v_code text;
  v_tier_id uuid;
  v_tier_key text;
  v_tier_text text;
begin
  v_numbered_only := coalesce(
    (select t.inventory_numbered_codes_only from public.tenants t where t.id = v_tenant_id),
    false
  );
  untiered := false;

  if nullif(p_item->>'category_key', '') is not null then
    select c.id into v_category_id
    from public.inventory_categories c
    where c.key = p_item->>'category_key'
      and c.tenant_id = v_tenant_id;
  end if;
  if v_category_id is null then
    v_category_id := public.resolve_inventory_category(p_item->>'type', v_tenant_id);
  end if;

  -- created_at from the clock rather than the transaction (#1420): the labels
  -- printed for a donation come out in the order its items were entered.
  insert into public.inventory_items
    (donation_id, description, size, type, gender, condition, face_value, notes, intended_use, category_id, photo_url, created_at)
  values (
    p_donation_id,
    p_item->>'description',
    p_item->>'size',
    p_item->>'type',
    p_item->>'gender',
    p_item->>'condition',
    nullif(p_item->>'face_value', '')::numeric,
    p_item->>'notes',
    coalesce(nullif(p_item->>'intended_use', ''), 'gear_library'),
    v_category_id,
    -- Anything that isn't an http(s) URL is dropped; see 20260907170000.
    case when p_item->>'photo_url' ~ '^https?://' then p_item->>'photo_url' end,
    clock_timestamp()
  )
  returning id into item_id;

  insert into public.inventory_movements (inventory_item_id, movement_type, quantity, reason)
  values (item_id, 'received', 1, p_received_reason);

  -- The item's code (#1420, #1541): a scanned label is bound, otherwise a new
  -- code is generated unless the tenant labels with numbered codes only. A
  -- code that is not a free label of this tenant fails the whole save.
  v_asset_tag := upper(nullif(btrim(p_item->>'asset_tag'), ''));
  if v_asset_tag is not null then
    if not v_numbered_only then
      update public.inventory_item_tags
         set item_id = add_donation_item.item_id
       where tenant_id = v_tenant_id
         and kind = 'asset_tag'
         and value = v_asset_tag
         and inventory_item_tags.item_id is null
         and retired_at is null
      returning value into v_code;
    end if;
    if v_code is null then
      update public.inventory_item_tags
         set item_id = add_donation_item.item_id
       where tenant_id = v_tenant_id
         and kind = 'numbered'
         and number = public.inventory_numbered_tag_number(v_asset_tag)
         and inventory_item_tags.item_id is null
         and retired_at is null
      returning value into v_code;
    end if;
    if v_code is null then
      if exists (
        select 1 from public.inventory_item_tags t
         where t.tenant_id = v_tenant_id
           and t.retired_at is not null
           and (
             (t.kind = 'asset_tag' and t.value = v_asset_tag)
             or (t.kind = 'numbered' and t.number = public.inventory_numbered_tag_number(v_asset_tag))
           )
      ) then
        raise exception 'Label % was retired as damaged or lost', v_asset_tag
          using errcode = 'P0001', hint = 'asset_tag_unavailable';
      end if;
      if v_numbered_only and exists (
        select 1 from public.inventory_item_tags t
         where t.tenant_id = v_tenant_id
           and t.kind = 'asset_tag'
           and t.value = v_asset_tag
      ) then
        raise exception 'Label % is a random code, and this organization labels items with numbered codes only', v_asset_tag
          using errcode = 'P0001', hint = 'asset_tag_not_numbered';
      end if;
      raise exception 'Label % is not an unused label or a free numbered code', v_asset_tag
        using errcode = 'P0001', hint = 'asset_tag_unavailable';
    end if;
  elsif not v_numbered_only then
    insert into public.inventory_item_tags (tenant_id, item_id, kind, value)
    values (v_tenant_id, add_donation_item.item_id, 'asset_tag', '')
    returning value into v_code;
  end if;
  asset_tag := v_code;

  v_barcode := nullif(btrim(p_item->>'barcode'), '');
  if v_barcode is not null then
    insert into public.inventory_item_tags (tenant_id, item_id, kind, value)
    values (v_tenant_id, add_donation_item.item_id, 'barcode', v_barcode);
  end if;

  if p_giveaway_id is not null then
    v_tier_key := nullif(p_item->>'giveaway_tier', '');
    if v_tier_key is not null then
      select t.id into v_tier_id
      from public.giveaway_tiers t
      where t.giveaway_id = p_giveaway_id and t.key = v_tier_key;
    end if;

    if v_tier_id is null then
      select concat_ws(' ', g.label, c.label, p_item->>'type')
      into v_tier_text
      from public.inventory_categories c
      join public.inventory_category_groups g on g.id = c.group_id
      where c.id = v_category_id;

      v_tier_id := public.suggest_giveaway_tier(
        p_giveaway_id, coalesce(v_tier_text, p_item->>'type')
      );
    end if;

    if v_tier_id is null then
      untiered := true;
    else
      perform public.grant_giveaway_tickets(
        p_giveaway_id, v_tier_id, 1, p_donation_id, add_donation_item.item_id, null
      );
    end if;
  end if;
end;
$$;

revoke execute on function public.add_donation_item(uuid, jsonb, uuid, text) from public, anon, authenticated;

-- The tiered giveaway of an event, if it has one: what intake grants against.
create function public.event_tiered_giveaway_id(p_event_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select g.id
    from public.giveaways g
   where g.event_id = p_event_id
     and g.tenant_id = public.current_tenant_id()
     and exists (select 1 from public.giveaway_tiers t where t.giveaway_id = g.id);
$$;

revoke execute on function public.event_tiered_giveaway_id(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. create_donation_with_items, its loop now add_donation_item
-- ---------------------------------------------------------------------------

create or replace function public.create_donation_with_items(
  p_donor_name text,
  p_donor_is_anonymous boolean,
  p_donor_source_type text,
  p_donor_email text,
  p_donor_phone text,
  p_donor_notes text,
  p_items jsonb,
  p_event_id uuid default null,
  p_donated_at date default null,
  p_donor_id uuid default null,
  p_notes text default null
)
returns table (
  donation_id uuid,
  inventory_item_ids uuid[],
  giveaway_id uuid,
  untiered_item_ids uuid[],
  asset_tags text[]
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_donor_id uuid;
  v_donation_id uuid;
  v_item jsonb;
  v_added record;
  v_item_ids uuid[] := '{}';
  v_giveaway_id uuid;
  v_untiered uuid[] := '{}';
  v_tenant_id uuid := public.current_tenant_id();
  v_codes text[] := '{}';
begin
  if not (public.has_permission('finance', 'manage') or public.has_permission('inventory_intake', 'manage')) then
    raise exception 'Not authorized to record a donation';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 then
    raise exception 'At least one item is required';
  end if;

  if p_event_id is not null and not exists (
    select 1 from public.events where id = p_event_id and tenant_id = v_tenant_id
  ) then
    raise exception 'Event not found';
  end if;

  -- An anonymous donation has no donor (#1592); see 20261012100000.
  if p_donor_is_anonymous then
    if p_donor_id is not null then
      raise exception 'An anonymous donation has no donor';
    end if;
    v_donor_id := null;
  elsif p_donor_id is not null then
    if not exists (
      select 1 from public.people where id = p_donor_id and tenant_id = v_tenant_id
    ) then
      raise exception 'Donor not found';
    end if;
    v_donor_id := p_donor_id;
  elsif p_donor_email is null or p_donor_email = '' then
    insert into public.people (name, is_anonymous, source_type, email, phone, notes)
    values (p_donor_name, false, p_donor_source_type, p_donor_email, p_donor_phone, p_donor_notes)
    returning id into v_donor_id;
  else
    v_donor_id := public.resolve_or_create_person_by_email(
      p_donor_name, p_donor_email, p_donor_phone, p_donor_notes, p_donor_source_type, null
    );
  end if;

  -- The caller's own calendar day, not the database's (#1053).
  insert into public.donations (donor_id, event_id, donated_at, notes)
  values (v_donor_id, p_event_id, coalesce(p_donated_at, current_date), nullif(btrim(p_notes), ''))
  returning id into v_donation_id;

  if p_event_id is not null then
    v_giveaway_id := public.event_tiered_giveaway_id(p_event_id);
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_added
      from public.add_donation_item(v_donation_id, v_item, v_giveaway_id, 'Donation intake');
    v_item_ids := array_append(v_item_ids, v_added.item_id);
    v_codes := array_append(v_codes, v_added.asset_tag);
    if v_added.untiered then
      v_untiered := array_append(v_untiered, v_added.item_id);
    end if;
  end loop;

  return query select v_donation_id, v_item_ids, v_giveaway_id, v_untiered, v_codes;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. update_donation_with_items
-- ---------------------------------------------------------------------------

-- p_updates:   [{id, description, category_id, type, size, gender, condition,
--                face_value, intended_use, notes}] -- an item's whole edit.
-- p_additions: intake's item shape (create_donation_with_items' p_items).
-- p_removals:  [{id, reason}].
-- Anything refused raises, and nothing is saved. The hints name the rule:
-- item_not_removable, last_item, sponsor_donation, plus intake's asset-tag
-- hints for an added item's label.
create function public.update_donation_with_items(
  p_donation_id uuid,
  p_donated_at date,
  p_notes text,
  p_event_id uuid,
  p_updates jsonb default '[]',
  p_additions jsonb default '[]',
  p_removals jsonb default '[]'
)
returns table (
  added_item_ids uuid[],
  added_asset_tags text[],
  giveaway_id uuid,
  untiered_item_ids uuid[],
  tickets_changed boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
  v_item jsonb;
  v_item_id uuid;
  v_row public.inventory_items%rowtype;
  v_category_id uuid;
  v_reason text;
  v_added record;
  v_added_ids uuid[] := '{}';
  v_codes text[] := '{}';
  v_untiered uuid[] := '{}';
  v_giveaway_id uuid;
  v_voided_giveaway_id uuid;
  v_tickets_changed boolean := false;
  v_deleted integer;
begin
  p_updates := coalesce(p_updates, '[]');
  p_additions := coalesce(p_additions, '[]');
  p_removals := coalesce(p_removals, '[]');
  if jsonb_typeof(p_updates) <> 'array' or jsonb_typeof(p_additions) <> 'array'
     or jsonb_typeof(p_removals) <> 'array' then
    raise exception 'Item changes must be arrays';
  end if;

  -- The donation's own fields: who could already edit them (updateDonationAction).
  if not (public.has_permission('finance', 'manage') or public.has_permission('inventory', 'manage')) then
    raise exception 'Not authorized to edit a donation';
  end if;
  -- Its items: who could already edit an item (updateInventoryItemAction).
  if (jsonb_array_length(p_updates) + jsonb_array_length(p_additions) + jsonb_array_length(p_removals)) > 0
     and not (public.has_permission('inventory', 'manage') or public.has_permission('inventory_intake', 'manage')) then
    raise exception 'Not authorized to edit a donation''s items';
  end if;

  perform 1 from public.donations
   where id = p_donation_id and tenant_id = v_tenant_id
     for update;
  if not found then
    raise exception 'Donation not found';
  end if;

  if p_donated_at is null then
    raise exception 'Date received is required';
  end if;
  if p_event_id is not null and not exists (
    select 1 from public.events where id = p_event_id and tenant_id = v_tenant_id
  ) then
    raise exception 'Event not found';
  end if;

  if (jsonb_array_length(p_additions) + jsonb_array_length(p_removals)) > 0
     and exists (
       select 1 from public.event_sponsors s
        where s.donation_id = p_donation_id and s.tenant_id = v_tenant_id
     ) then
    raise exception 'This donation is a sponsorship''s in-kind gift; change its items on the sponsorship'
      using errcode = 'P0001', hint = 'sponsor_donation';
  end if;

  update public.donations
     set donated_at = p_donated_at,
         notes = nullif(btrim(p_notes), ''),
         event_id = p_event_id
   where id = p_donation_id;

  -- Edits to items already on the donation.
  for v_item in select * from jsonb_array_elements(p_updates)
  loop
    v_item_id := (v_item->>'id')::uuid;
    v_category_id := (v_item->>'category_id')::uuid;
    if v_category_id is not null and not exists (
      select 1 from public.inventory_categories
       where id = v_category_id and tenant_id = v_tenant_id
    ) then
      raise exception 'Category not found';
    end if;
    update public.inventory_items
       set description = btrim(v_item->>'description'),
           category_id = v_category_id,
           type = nullif(btrim(v_item->>'type'), ''),
           size = nullif(btrim(v_item->>'size'), ''),
           gender = nullif(v_item->>'gender', ''),
           condition = v_item->>'condition',
           face_value = nullif(v_item->>'face_value', '')::numeric,
           intended_use = coalesce(nullif(v_item->>'intended_use', ''), 'gear_library'),
           notes = nullif(btrim(v_item->>'notes'), '')
     where id = v_item_id
       and donation_id = p_donation_id
       and tenant_id = v_tenant_id
       and status <> 'removed';
    if not found then
      raise exception 'Item not found on this donation';
    end if;
  end loop;

  -- Removals, each checked against what would be left pointing at it.
  perform set_config('app.inventory_tag_release_reason', 'removed', true);
  for v_item in select * from jsonb_array_elements(p_removals)
  loop
    v_item_id := (v_item->>'id')::uuid;
    v_reason := nullif(btrim(v_item->>'reason'), '');
    if v_reason is null then
      raise exception 'Say why the item is being removed';
    end if;

    select * into v_row from public.inventory_items
     where id = v_item_id and donation_id = p_donation_id
       and tenant_id = v_tenant_id and status <> 'removed'
       for update;
    if not found then
      raise exception 'Item not found on this donation';
    end if;

    if v_row.status <> 'available' then
      raise exception '“%” is %; only an available item can be removed', v_row.description, v_row.status
        using errcode = 'P0001', hint = 'item_not_removable';
    end if;
    if exists (
         select 1 from public.inventory_movements m
          where m.inventory_item_id = v_item_id
            and m.movement_type not in ('received', 'corrected')
       ) or exists (
         select 1 from public.inventory_distribution_draft_items d
          where d.tenant_id = v_tenant_id and d.item_id = v_item_id
       ) then
      raise exception '“%” has been handed out, reserved or put on a distribution; undo that before removing it', v_row.description
        using errcode = 'P0001', hint = 'item_not_removable';
    end if;
    if exists (
         select 1 from public.giveaway_prizes p where p.source_inventory_item_id = v_item_id
       ) or exists (
         select 1 from public.content_opportunities c
          where c.tenant_id = v_tenant_id and c.featured_inventory_item_id = v_item_id
       ) then
      raise exception '“%” is a giveaway prize or featured in a post; unlink it before removing it', v_row.description
        using errcode = 'P0001', hint = 'item_not_removable';
    end if;

    -- Its codes: a label goes back to unused, a numbered code becomes free
    -- (the assignment trigger records 'removed'); a barcode or NFC row is the
    -- item's own and goes with it.
    update public.inventory_item_tags
       set item_id = null
     where tenant_id = v_tenant_id and item_id = v_item_id
       and kind in ('asset_tag', 'numbered');
    delete from public.inventory_item_tags
     where tenant_id = v_tenant_id and item_id = v_item_id;

    with voided as (
      delete from public.giveaway_ticket_grants g
       where g.inventory_item_id = v_item_id
      returning g.giveaway_id
    )
    select count(*), max(voided.giveaway_id::text)::uuid into v_deleted, v_voided_giveaway_id
      from voided;
    if v_deleted > 0 then
      v_tickets_changed := true;
    end if;

    update public.inventory_items set status = 'removed' where id = v_item_id;
    insert into public.inventory_movements (inventory_item_id, movement_type, quantity, reason)
    values (v_item_id, 'corrected', 1, 'Removed from donation: ' || v_reason);
  end loop;
  perform set_config('app.inventory_tag_release_reason', '', true);

  -- Additions, as intake would have recorded them at the donation's event.
  if jsonb_array_length(p_additions) > 0 then
    if p_event_id is not null then
      v_giveaway_id := public.event_tiered_giveaway_id(p_event_id);
    end if;
    for v_item in select * from jsonb_array_elements(p_additions)
    loop
      select * into v_added
        from public.add_donation_item(p_donation_id, v_item, v_giveaway_id, 'Added to donation');
      v_added_ids := array_append(v_added_ids, v_added.item_id);
      v_codes := array_append(v_codes, v_added.asset_tag);
      if v_added.untiered then
        v_untiered := array_append(v_untiered, v_added.item_id);
      end if;
    end loop;
    if v_giveaway_id is not null then
      v_tickets_changed := true;
    end if;
  end if;

  if not exists (
    select 1 from public.inventory_items
     where donation_id = p_donation_id and status <> 'removed'
  ) then
    raise exception 'A donation needs at least one item'
      using errcode = 'P0001', hint = 'last_item';
  end if;

  return query select
    v_added_ids,
    v_codes,
    coalesce(v_giveaway_id, v_voided_giveaway_id),
    v_untiered,
    v_tickets_changed;
end;
$$;

revoke execute on function public.update_donation_with_items(uuid, date, text, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.update_donation_with_items(uuid, date, text, uuid, jsonb, jsonb, jsonb) to authenticated;

comment on function public.update_donation_with_items(uuid, date, text, uuid, jsonb, jsonb, jsonb) is
  'Edits a donation and its items in one transaction (#1976): the donation''s date, notes and event, item edits, items added as intake adds them, and items removed (soft, reason required, only an available item nothing links to; its codes released and its giveaway tickets voided).';

-- ---------------------------------------------------------------------------
-- 6. Security-definer readers that total items regardless of status
-- ---------------------------------------------------------------------------

-- get_finance_report_data from 20261011140000, with removed items left out
-- of in_kind_items.
create or replace function public.get_finance_report_data(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_tenant_id uuid := public.current_tenant_id();
  v_zone text;
begin
  if not public.has_permission('finance_reports', 'view') then
    raise exception 'Not authorized to view financial reports';
  end if;

  if p_from is null or p_to is null then
    raise exception 'Both a from date and a to date are required';
  end if;

  if p_from > p_to then
    raise exception 'The from date must not be after the to date';
  end if;

  -- The reporting zone. Read straight from app_settings rather than through
  -- public.org_timezone: this function is already security definer, and the
  -- view exists for the application's sake, not this one's.
  --
  -- Two fallbacks to UTC, both deliberate. A tenant with no row has never had
  -- a zone and UTC is what every report before #1065 assumed, so nothing
  -- changes for it. A row holding something Postgres does not recognise would
  -- make `at time zone` raise, and a report that will not open is worse than
  -- one that opens on the old boundary -- the settings form rejects such a
  -- value, so this only catches a hand-edited row.
  select coalesce(value #>> '{}', 'UTC') into v_zone
  from public.app_settings
  where tenant_id = v_tenant_id and key = 'org.timezone';

  if v_zone is null or not exists (
    select 1 from pg_timezone_names where name = v_zone
  ) then
    v_zone := 'UTC';
  end if;

  select jsonb_build_object(
    'revenue', coalesce((
      select jsonb_agg(jsonb_build_object(
        'source', revs.source,
        'amount', revs.amount,
        'event_id', revs.event_id,
        'event_name', evt.name
      ) order by revs.received_date, revs.id)
      from public.event_revenue revs
      left join public.events evt on evt.id = revs.event_id
      where revs.tenant_id = v_tenant_id
        and revs.received_date between p_from and p_to
    ), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', exps.status,
        'amount', exps.amount,
        'event_id', exps.event_id,
        'event_name', evt.name
      ) order by exps.expense_date, exps.id)
      from public.event_expenses exps
      left join public.events evt on evt.id = exps.event_id
      where exps.tenant_id = v_tenant_id
        and exps.expense_date between p_from and p_to
    ), '[]'::jsonb),
    'reimbursements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', reims.status,
        'amount', reims.amount,
        'event_id', reims.event_id,
        'event_name', evt.name
      ) order by reims.created_at, reims.id)
      from public.reimbursements reims
      left join public.events evt on evt.id = reims.event_id
      where reims.tenant_id = v_tenant_id
        and reims.created_at >= (p_from::timestamp at time zone v_zone)
        and reims.created_at < ((p_to + 1)::timestamp at time zone v_zone)
    ), '[]'::jsonb),
    'in_kind_items', coalesce((
      select jsonb_agg(jsonb_build_object('face_value', items.face_value)
        order by dons.donated_at, items.id)
      from public.inventory_items items
      join public.donations dons on dons.id = items.donation_id
      where items.tenant_id = v_tenant_id
        and dons.donated_at between p_from and p_to
        and items.status <> 'removed'
    ), '[]'::jsonb),
    'monetary_donations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'amount', mds.amount,
        'event_id', mds.event_id,
        'event_name', evt.name,
        'donor_name', ppl.name
      ) order by mds.received_date, mds.id)
      from public.monetary_donations mds
      left join public.events evt on evt.id = mds.event_id
      left join public.people ppl on ppl.id = mds.donor_id
      where mds.tenant_id = v_tenant_id
        and mds.received_date between p_from and p_to
    ), '[]'::jsonb),
    -- Completed sales only: a voided sale's row stays for the audit trail
    -- with its stock returned, and must not reach any total.
    --
    -- `amount` is net of tax (#997): collected tax is money held for the
    -- state, not income, so the Merchandise line and every income figure
    -- built on it stay net. The tax rides alongside as its own key so the
    -- report can show what is owed.
    'sales', coalesce((
      select jsonb_agg(jsonb_build_object(
        'amount', sls.total - sls.tax_amount,
        'tax', sls.tax_amount,
        'sold_at', sls.sold_at,
        'event_id', sls.event_id,
        'event_name', evt.name
      ) order by sls.sold_at, sls.id)
      from public.sales sls
      left join public.events evt on evt.id = sls.event_id
      where sls.tenant_id = v_tenant_id
        and sls.status = 'completed'
        and sls.sold_at >= (p_from::timestamp at time zone v_zone)
        and sls.sold_at < ((p_to + 1)::timestamp at time zone v_zone)
    ), '[]'::jsonb),
    -- #1576: giveaway ticket sales are money taken for raffle tickets and
    -- reached no finance total before. `sold_at` is an instant, so it is
    -- bucketed by the tenant's day like `sales`.
    'giveaway_ticket_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
        'amount', gts.amount,
        'sold_at', gts.sold_at,
        'event_id', gvw.event_id,
        'event_name', evt.name
      ) order by gts.sold_at, gts.id)
      from public.giveaway_ticket_sales gts
      join public.giveaways gvw on gvw.id = gts.giveaway_id
      left join public.events evt on evt.id = gvw.event_id
      where gts.tenant_id = v_tenant_id
        and gts.sold_at >= (p_from::timestamp at time zone v_zone)
        and gts.sold_at < ((p_to + 1)::timestamp at time zone v_zone)
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- my_giving_history from 20260916070000, with removed items left out.
create or replace function public.my_giving_history()
returns table (
  kind text,
  id uuid,
  received_on date,
  amount numeric,
  items text[],
  event_id uuid,
  event_name text
)
language sql
security definer
set search_path = public
stable
as $$
  select 'monetary'::text, d.id, d.received_date, d.amount, null::text[],
         d.event_id, e.name
    from public.monetary_donations d
    left join public.events e on e.id = d.event_id
   where d.donor_id = public.my_history_person_id('finance')

  union all
  select 'in_kind'::text, d.id, d.donated_at, null::numeric,
         (select array_agg(i.description order by i.description)
            from public.inventory_items i
           where i.donation_id = d.id
             and i.status <> 'removed'),
         d.event_id, e.name
    from public.donations d
    left join public.events e on e.id = d.event_id
   where d.donor_id = public.my_history_person_id('inventory')

   order by 3 desc, 1, 2;
$$;

