-- ---------------------------------------------------------------------------
-- Confirm a drifted legal document is still accurate without republishing
-- (#1965)
-- ---------------------------------------------------------------------------
--
-- A tenant's own published legal document shows "Needs review" once the
-- site's collection surface moves on from the fingerprint stored at publish
-- time (`legal_surface.<document>`, #1292). Until now only
-- `publish_site_content()` wrote that fingerprint, and only for a slot with a
-- pending draft, so an administrator who read the text and found it still
-- accurate had to save an unchanged draft and republish it -- and, with
-- `legal_approval.required` on, get somebody else to approve the republish --
-- just to say so.
--
-- This re-records the fingerprint against the surface the caller computed,
-- without touching the text: no `site_content` change, no
-- `legal_document_versions` row. The original `published_at` is kept and
-- `confirmed_at` / `confirmed_by` are added beside it, so the portal can say
-- "confirmed on ..." rather than claim a publish that did not happen. A later
-- publish replaces the whole value and so drops the confirmation with it,
-- which is right: the new text is its own claim.
--
-- Gated exactly as publishing is (`site_content:manage`), because confirming
-- the words still describe the site is the same claim a publish makes. With
-- the tenant's second-approver gate on it also requires the approval record a
-- gated publish requires -- a reference naming the decision and review notes
-- -- and stores it on the fingerprint.
--
-- SECURITY DEFINER because `app_settings` writes are otherwise gated on
-- `system_settings:manage`, which is not the permission this claim belongs to.
-- The function writes one row, under one key shape, for the caller's own
-- tenant, after checking the document is the tenant's own text and in force.

create or replace function public.confirm_legal_surface(
  p_document text,
  p_surfaces jsonb,
  p_approval jsonb default null
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_now timestamptz := now();
  v_key text;
  v_existing jsonb;
  v_gated boolean;
  v_reference text;
  v_notes text;
  v_value jsonb;
  v_name text;
begin
  if v_tenant is null then
    raise exception 'NO_TENANT';
  end if;
  if not public.has_permission('site_content', 'manage') then
    raise exception 'FORBIDDEN';
  end if;

  -- The document key is interpolated into two setting keys and a slot key, so
  -- it is held to the shape every registry key has.
  if p_document is null or p_document !~ '^[a-z_]+$' then
    raise exception 'UNKNOWN_DOCUMENT';
  end if;

  if p_surfaces is null
     or jsonb_typeof(p_surfaces) <> 'array'
     or exists (
       select 1 from jsonb_array_elements(p_surfaces) as element
       where jsonb_typeof(element) <> 'string'
     ) then
    raise exception 'INVALID_SURFACES';
  end if;

  -- Only the tenant's own published text has a fingerprint to confirm. The
  -- platform's document regenerates from the live configuration and cannot
  -- drift; its confirmation is `legal_acknowledged.*` (#1321).
  if not exists (
    select 1 from public.site_content sc
    where sc.tenant_id = v_tenant
      and sc.key = 'legal.' || p_document
      and sc.value is not null
  ) then
    raise exception 'NOT_OWN_TEXT';
  end if;

  -- And only text being served. The privacy policy is always in force; every
  -- other document is in force only while its publication flag is `true`.
  if p_document <> 'privacy' and not exists (
    select 1 from public.app_settings s
    where s.tenant_id = v_tenant
      and s.key = 'legal_publication.' || p_document
      and s.value = to_jsonb(true)
  ) then
    raise exception 'NOT_IN_FORCE';
  end if;

  v_gated := coalesce(
    (select s.value = to_jsonb(true)
       from public.app_settings s
      where s.tenant_id = v_tenant
        and s.key = 'legal_approval.required'),
    false);

  if v_gated then
    v_reference := nullif(btrim(coalesce(p_approval ->> 'reference', '')), '');
    v_notes := nullif(btrim(coalesce(p_approval ->> 'notes', '')), '');
    if v_reference is null or v_notes is null then
      raise exception 'APPROVAL_REQUIRED';
    end if;
  end if;

  v_key := 'legal_surface.' || p_document;

  select s.value into v_existing
  from public.app_settings s
  where s.tenant_id = v_tenant and s.key = v_key;

  -- The confirmer's name as it reads today, stored beside the id rather than
  -- joined on read: the portal shell reads this row on every render for a
  -- site-content admin, and it is the historical answer anyway, as
  -- `legal_acknowledged.*` reasons (#1321).
  select nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name',
                               u.raw_user_meta_data ->> 'name',
                               u.email)), '')
    into v_name
  from auth.users u
  where u.id = auth.uid();

  v_value := jsonb_build_object(
    'surfaces', (select coalesce(jsonb_agg(element order by element), '[]')
                   from (select distinct e #>> '{}' as element
                           from jsonb_array_elements(p_surfaces) e) d),
    -- Kept, never invented: a document published before fingerprints existed
    -- has none, and the portal then names only the confirmation.
    'published_at', v_existing -> 'published_at',
    'confirmed_at', v_now,
    'confirmed_by', auth.uid(),
    'confirmed_by_name', v_name
  );
  if v_gated then
    v_value := v_value || jsonb_build_object(
      'approval_reference', v_reference,
      'review_notes', v_notes
    );
  end if;

  insert into public.app_settings (tenant_id, key, value, updated_by)
  values (v_tenant, v_key, v_value, auth.uid())
  on conflict (tenant_id, key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by;

  return v_now;
end;
$$;

revoke all on function public.confirm_legal_surface(text, jsonb, jsonb) from public, anon;
grant execute on function public.confirm_legal_surface(text, jsonb, jsonb) to authenticated;

comment on function public.confirm_legal_surface(text, jsonb, jsonb) is
  'Records that the caller''s tenant''s own, in-force legal document still describes what the site collects, without republishing it (#1965). Rewrites legal_surface.<document> with the caller-computed surfaces, keeps the original published_at and adds confirmed_at/confirmed_by/confirmed_by_name. Gated on site_content:manage like publish_site_content(); with legal_approval.required on, p_approval {"reference", "notes"} is required and stored. Writes no site_content and no legal_document_versions row.';
