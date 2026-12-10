-- #1954: a donation import can assign every inserted row to one event
-- (finance spec §5.26).
--
-- When a provider export is all gifts to one event's fundraiser, every row
-- used to land with `event_id` null and the treasurer linked them one at a
-- time before the event's Cash donations figure was right. The import gains
-- `p_event_id`: when set, every row it INSERTS carries that event. Rows it
-- skips as duplicates are left exactly as they are -- the import's
-- skip-not-update rule (#1390) holds, so re-importing a file with a
-- different event chosen never moves a gift.
--
-- Dropped and recreated rather than overloaded: a second signature would let
-- PostgREST resolve a two-argument call to either one. The body is
-- 20260923060000's, with the event check and the insert's `event_id` as the
-- only changes. `event_id` is not frozen by `freeze_imported_figures`, so a
-- row linked here can still be relinked from the donation itself.

drop function public.bulk_import_monetary_donations(jsonb, text);

create function public.bulk_import_monetary_donations(
  p_rows jsonb,
  p_processor_label text default '',
  p_event_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
  v_label text := nullif(btrim(coalesce(p_processor_label, '')), '');
  v_zone text;
  v_total int;
  v_inserted int;
  v_row jsonb;
  v_amount numeric(10, 2);
  v_gross numeric(10, 2);
  v_fee numeric(10, 2);
begin
  if not public.has_permission('finance', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;
  if v_tenant_id is null then
    raise exception 'PERMISSION_DENIED';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'IMPORT_ROWS_INVALID';
  end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 then
    raise exception 'IMPORT_EMPTY';
  end if;
  -- A month of a small organization's gifts, with room to spare. The cap is
  -- here because every inserted row also writes an audit row: 500 is a page
  -- of audit history somebody can still read, and a file bigger than that is
  -- a year being loaded at once, which wants splitting anyway.
  if v_total > 500 then
    raise exception 'IMPORT_TOO_MANY_ROWS';
  end if;

  if length(coalesce(v_label, '')) > 60 then
    raise exception 'PROCESSOR_LABEL_TOO_LONG';
  end if;

  -- #1954: definer, so this is the tenant check the table's policies would
  -- have made. An event of another tenant reads as not found, never as
  -- somebody else's event.
  if p_event_id is not null and not exists (
    select 1 from public.events where id = p_event_id and tenant_id = v_tenant_id
  ) then
    raise exception 'EVENT_NOT_FOUND';
  end if;

  -- The organization's own day (#1065), read the way get_finance_report_data
  -- reads it and falling back the same way: a tenant that has never set a zone
  -- gets UTC, which is what every report assumed before #1065, and a
  -- hand-edited value Postgres does not recognise gets UTC rather than making
  -- `at time zone` raise mid-import.
  select coalesce(value #>> '{}', 'UTC') into v_zone
  from public.app_settings
  where tenant_id = v_tenant_id and key = 'org.timezone';

  if v_zone is null or not exists (
    select 1 from pg_timezone_names where name = v_zone
  ) then
    v_zone := 'UTC';
  end if;

  -- Validate every row before writing any of them. A half-applied import is
  -- worse than a refused one: the reader cannot tell which half.
  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    if jsonb_typeof(v_row) <> 'object' then
      raise exception 'IMPORT_ROW_INVALID';
    end if;
    if coalesce(btrim(v_row ->> 'external_reference'), '') = '' then
      raise exception 'IMPORT_REFERENCE_REQUIRED';
    end if;
    if length(v_row ->> 'external_reference') > 200 then
      raise exception 'IMPORT_REFERENCE_TOO_LONG';
    end if;
    -- Typed before cast, not after: `('abc')::numeric` raises a Postgres error
    -- the UI has no sentence for, where a refused row has one.
    if jsonb_typeof(v_row -> 'amount') <> 'number' then
      raise exception 'IMPORT_AMOUNT_INVALID';
    end if;
    if coalesce(jsonb_typeof(v_row -> 'gross_amount'), 'null')
         not in ('number', 'null') then
      raise exception 'IMPORT_GROSS_INVALID';
    end if;
    if coalesce(jsonb_typeof(v_row -> 'fee_amount'), 'null')
         not in ('number', 'null') then
      raise exception 'IMPORT_FEE_INVALID';
    end if;

    v_amount := (v_row ->> 'amount')::numeric;
    v_gross := (v_row ->> 'gross_amount')::numeric;
    v_fee := (v_row ->> 'fee_amount')::numeric;

    if v_amount < 0 or v_amount <> round(v_amount, 2) then
      raise exception 'IMPORT_AMOUNT_INVALID';
    end if;
    if v_gross is not null and (v_gross < 0 or v_gross <> round(v_gross, 2)) then
      raise exception 'IMPORT_GROSS_INVALID';
    end if;
    if v_fee is not null and (v_fee < 0 or v_fee <> round(v_fee, 2)) then
      raise exception 'IMPORT_FEE_INVALID';
    end if;
    if v_gross is not null and v_fee is not null and v_amount <> v_gross - v_fee then
      raise exception 'IMPORT_AMOUNT_MISMATCH';
    end if;

    if coalesce(btrim(v_row ->> 'received_at'), '') = '' then
      raise exception 'IMPORT_RECEIVED_AT_REQUIRED';
    end if;
    begin
      perform (v_row ->> 'received_at')::timestamptz;
    exception when others then
      raise exception 'IMPORT_RECEIVED_AT_INVALID';
    end;
  end loop;

  with parsed as (
    select
      btrim(row_value ->> 'external_reference') as external_reference,
      (row_value ->> 'amount')::numeric(10, 2) as amount,
      (row_value ->> 'gross_amount')::numeric(10, 2) as gross_amount,
      (row_value ->> 'fee_amount')::numeric(10, 2) as fee_amount,
      -- The instant, read as a day in the organization's zone. `at time zone`
      -- on a timestamptz returns the wall clock there, which is exactly the
      -- day the organization would say the gift arrived.
      (((row_value ->> 'received_at')::timestamptz at time zone v_zone)::date)
        as received_date,
      nullif(btrim(coalesce(row_value ->> 'notes', '')), '') as notes
    from jsonb_array_elements(p_rows) as row_value
  ),
  written as (
    insert into public.monetary_donations (
      tenant_id, donor_id, event_id, amount, method, received_date, notes,
      source, external_reference, processor_label, gross_amount, fee_amount
    )
    select
      v_tenant_id,
      -- Never a person. See the header: an import that populated the
      -- directory in bulk would be a retention decision nobody made.
      null,
      -- #1954: the one event the whole file belongs to, or none. Only rows
      -- inserted here carry it; a skipped duplicate is not updated.
      p_event_id,
      parsed.amount,
      -- Every processor gift was paid online, whatever the donor's card was.
      -- `method` is not null on this table and the import has nothing truer to
      -- put there; the provider's own name rides in `processor_label`.
      'online',
      parsed.received_date,
      parsed.notes,
      'import',
      parsed.external_reference,
      v_label,
      parsed.gross_amount,
      parsed.fee_amount
    from parsed
    -- Matches the partial unique index above, which is what lets a repeated
    -- export land as a no-op. Duplicates *within* one file are skipped by the
    -- same clause rather than raising, which `do update` could not do.
    on conflict (tenant_id, external_reference) where external_reference is not null
      do nothing
    returning 1
  )
  select count(*) into v_inserted from written;

  return jsonb_build_object(
    'inserted', v_inserted,
    'skipped', v_total - v_inserted
  );
end;
$$;

comment on function public.bulk_import_monetary_donations(jsonb, text, uuid) is
  'Imports a processor''s CSV export into monetary_donations (#1390). Gated on finance:manage. Upserts on (tenant_id, external_reference) as skip-not-update, so re-importing an overlapping export is a no-op, and buckets each instant onto the organization''s own day via app_settings.org.timezone. Never creates a person. p_event_id (#1954), when set, is the event of the tenant every inserted row is linked to; EVENT_NOT_FOUND otherwise.';

revoke execute on function public.bulk_import_monetary_donations(jsonb, text, uuid) from public, anon;
grant execute on function public.bulk_import_monetary_donations(jsonb, text, uuid) to authenticated;
