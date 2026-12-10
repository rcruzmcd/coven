-- #1952: a giving link, goal and end date per event (finance spec §5.25,
-- "Per-event giving").
--
-- Online giving (#1389) is one `giving.*` link for the whole tenant. A tenant
-- raising money for one event had nowhere to keep that event's link, so it
-- lived in a DM thread and the portal could not say what the event was
-- raising toward. Five optional columns on `events` now hold it.
--
-- Provider-agnostic, exactly as §5.25 is: a URL and a free-text label, no
-- vendor enum. Some providers forbid publishing a fundraiser on a public
-- website ("invitation-based", link only), so the link is `share_only` by
-- default: the portal shows it and the stable redirect (#1953) serves it, and
-- the public event page and `public_events` never carry it. `public` puts a
-- "Support this event" card on `/events/e/[id]`.
--
-- WHO MAY WRITE. The columns are money configuration, so they are written
-- under `finance:manage` -- set_giving_settings()'s own gate -- not under the
-- event's own manage. set_event_giving() below is the write path; a trigger
-- refuses a raw PostgREST update of these columns from anyone without
-- `finance:manage`, since the "events update" policy would otherwise let any
-- event manager publish a link.
--
-- VALIDATION LIVES HERE. A public event page renders `giving_url` as a link,
-- so the check constraint is what keeps a `javascript:` URL off it, whatever
-- wrote the row. public.is_valid_giving_url() mirrors givingUrlError() in
-- src/lib/giving.ts and set_giving_settings()'s inline checks.

-- ---------------------------------------------------------------------------
-- 1. The URL rule, once
-- ---------------------------------------------------------------------------

create function public.is_valid_giving_url(p_url text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_authority text;
  v_host text;
begin
  if p_url is null then
    return false;
  end if;
  if length(p_url) > 500 or p_url !~ '^https://[^[:space:]]+$' then
    return false;
  end if;
  -- Authority = everything between the scheme and the first /, ? or #.
  v_authority := split_part(
    split_part(split_part(substring(p_url from 9), '/', 1), '?', 1), '#', 1);
  -- No `https://user:pass@host/`.
  if position('@' in v_authority) > 0 then
    return false;
  end if;
  v_host := split_part(v_authority, ':', 1);
  return v_host <> '' and position('.' in v_host) > 0 and v_host not like '%.';
end;
$$;

comment on function public.is_valid_giving_url(text) is
  'Whether a giving URL may be stored (#1952): https, at most 500 characters, no whitespace, a host with a dot in it, no embedded credentials. Mirrors givingUrlError() in src/lib/giving.ts and set_giving_settings().';

-- ---------------------------------------------------------------------------
-- 2. The columns
-- ---------------------------------------------------------------------------

alter table public.events
  add column giving_url text
    constraint events_giving_url_valid
    check (giving_url is null or public.is_valid_giving_url(giving_url)),
  add column giving_provider_label text
    constraint events_giving_provider_label_length
    check (giving_provider_label is null
           or length(giving_provider_label) between 1 and 60),
  add column giving_goal numeric(12, 2)
    constraint events_giving_goal_positive
    check (giving_goal is null or giving_goal > 0),
  add column giving_ends_on date,
  add column giving_visibility text not null default 'share_only'
    constraint events_giving_visibility_valid
    check (giving_visibility in ('share_only', 'public'));

comment on column public.events.giving_url is
  'Where a gift to this event is made (#1952): the provider''s own page, https only (is_valid_giving_url()). Null when the event has no giving link. Written by set_event_giving() under finance:manage.';
comment on column public.events.giving_provider_label is
  'Free text naming where giving_url opens, rendered as "opens on {label}" (#1952). Never a vendor enum (finance spec §5.25).';
comment on column public.events.giving_goal is
  'What the event is raising toward, in whole currency (#1952). Optional; progress against it is #1955.';
comment on column public.events.giving_ends_on is
  'The last day, in the event''s own timezone, the giving link is offered (#1952). After it the public card and public_events'' giving fields go away. Null: no end.';
comment on column public.events.giving_visibility is
  'share_only (default): the link is in the portal and the stable redirect only, never on the public site, for providers that forbid publishing it. public: a Support this event card on the public event page (#1952).';

-- ---------------------------------------------------------------------------
-- 3. Only finance:manage writes them
-- ---------------------------------------------------------------------------

-- A signed-in caller only: the service role, migrations and the demo reset
-- have no auth.uid() and are trusted already.
create function public.guard_event_giving()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or public.has_permission('finance', 'manage') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.giving_url is not null
       or new.giving_provider_label is not null
       or new.giving_goal is not null
       or new.giving_ends_on is not null
       or new.giving_visibility <> 'share_only' then
      raise exception 'PERMISSION_DENIED';
    end if;
  elsif (new.giving_url, new.giving_provider_label, new.giving_goal,
         new.giving_ends_on, new.giving_visibility)
        is distinct from
        (old.giving_url, old.giving_provider_label, old.giving_goal,
         old.giving_ends_on, old.giving_visibility) then
    raise exception 'PERMISSION_DENIED';
  end if;

  return new;
end;
$$;

create trigger events_guard_giving
  before insert or update on public.events
  for each row execute function public.guard_event_giving();

-- ---------------------------------------------------------------------------
-- 4. The write path
-- ---------------------------------------------------------------------------

-- Definer, because a finance manager need not hold events:manage, and the
-- "events update" policy would refuse them. The tenant check stands in for
-- that policy's own.
--
-- An empty URL clears the whole giving block: a goal and an end date with no
-- link to give through mean nothing anywhere.
create function public.set_event_giving(
  p_event_id uuid,
  p_url text,
  p_provider_label text,
  p_visibility text,
  p_goal numeric default null,
  p_ends_on date default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
  v_url text := btrim(coalesce(p_url, ''));
  v_label text := nullif(btrim(coalesce(p_provider_label, '')), '');
begin
  if v_tenant_id is null or not public.has_permission('finance', 'manage') then
    raise exception 'PERMISSION_DENIED';
  end if;

  if not exists (
    select 1 from public.events where id = p_event_id and tenant_id = v_tenant_id
  ) then
    raise exception 'EVENT_NOT_FOUND';
  end if;

  if v_url = '' then
    update public.events
       set giving_url = null,
           giving_provider_label = null,
           giving_goal = null,
           giving_ends_on = null,
           giving_visibility = 'share_only'
     where id = p_event_id and tenant_id = v_tenant_id;
    return;
  end if;

  if length(v_url) > 500 then
    raise exception 'GIVING_URL_TOO_LONG';
  end if;
  if not public.is_valid_giving_url(v_url) then
    raise exception 'GIVING_URL_INVALID';
  end if;
  if length(v_label) > 60 then
    raise exception 'PROVIDER_LABEL_TOO_LONG';
  end if;
  if p_goal is not null and (p_goal <= 0 or p_goal >= 10000000000) then
    raise exception 'GIVING_GOAL_INVALID';
  end if;
  if p_visibility is null or p_visibility not in ('share_only', 'public') then
    raise exception 'GIVING_VISIBILITY_INVALID';
  end if;

  update public.events
     set giving_url = v_url,
         giving_provider_label = v_label,
         giving_goal = p_goal,
         giving_ends_on = p_ends_on,
         giving_visibility = p_visibility
   where id = p_event_id and tenant_id = v_tenant_id;
end;
$$;

comment on function public.set_event_giving(uuid, text, text, text, numeric, date) is
  'Sets or clears an event''s giving link, label, goal, end date and visibility (#1952). finance:manage only; an empty URL clears all five.';

revoke execute on function public.set_event_giving(uuid, text, text, text, numeric, date) from public, anon;
grant execute on function public.set_event_giving(uuid, text, text, text, numeric, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The public view
-- ---------------------------------------------------------------------------

-- Appended at the end, as `create or replace view` requires; the filter is
-- 20261120100000's, unchanged. The four giving fields are null unless the
-- event is `public` and its end date has not passed in its own zone, so a
-- share-only link is never readable by `anon`.
create or replace view public.public_events with (security_barrier = true) as
select id, name, location, starts_at, ends_at, timezone, description, capacity,
       registration_enabled, registration_deadline, flier_url,
       carpools_enabled, carpool_cost_notice, minimum_age,
       asks_profile_questions, requires_waiver, shows_photo_notice,
       case when giving_open then giving_url end as giving_url,
       case when giving_open then giving_provider_label end as giving_provider_label,
       case when giving_open then giving_goal end as giving_goal,
       case when giving_open then giving_ends_on end as giving_ends_on
  from public.events,
       lateral (
         select giving_url is not null
            and giving_visibility = 'public'
            and (giving_ends_on is null
                 or giving_ends_on >= (now() at time zone timezone)::date)
           as giving_open
       ) g
 where ((visibility = 'public' and status = 'published') or public.event_previewed(id))
   and tenant_id = public.public_tenant_id();
