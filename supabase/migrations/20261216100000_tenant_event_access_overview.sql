-- #1992: per-event access on Administration > Users.
--
-- 1. OVERVIEW. list_event_access(p_event_id) (20261023120000) answers "who can
-- reach this event?" for its Access card. Users needs the other question --
-- "who outside our roles can reach what?" -- across every event at once. A
-- separate function rather than a nullable p_event_id on the first: that one is
-- readable with `events: manage`, and a tenant-wide list of who holds access is
-- administration's alone. Same rows, plus the event they are on.
--
-- 2. INVITES TO EXISTING ACCOUNTS. #1990 (20261215100000) took the address test
-- off the pending_role_grants insert policy: a staged row hands nobody
-- anything, and claim_pending_role_grants() applies it only for the address's
-- own owner once they sign in. The event invite policy copied that test, so a
-- constituent with a public-site account still could not be invited to an
-- event. The same reasoning applies here; the test stays where a link is
-- minted (grantEventAccessAction, before mintInviteLink).

-- ---------------------------------------------------------------------------
-- 1. Every grant and invite in the tenant
-- ---------------------------------------------------------------------------

create function public.list_tenant_event_access()
returns table (
  kind text,
  id uuid,
  event_id uuid,
  event_name text,
  event_starts_at timestamptz,
  user_id uuid,
  email text,
  name text,
  level text,
  areas text[],
  granted_by_name text,
  created_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select 'grant', g.id, e.id, e.name, e.starts_at, g.user_id, who.email, who.name,
         g.level, g.areas, coalesce(granter.name, granter.email), g.created_at
    from public.event_access_grants g
    join public.events e
      on e.tenant_id = g.tenant_id
     and e.id = g.event_id
    left join lateral public.event_access_account_name(g.user_id) who on true
    left join lateral public.event_access_account_name(g.granted_by) granter on true
   where g.tenant_id = (select public.current_tenant_id())
     and public.has_permission('administration', 'manage')
  union all
  select 'invite', i.id, e.id, e.name, e.starts_at, null, i.email, null,
         i.level, i.areas, coalesce(granter.name, granter.email), i.created_at
    from public.pending_event_access_grants i
    join public.events e
      on e.tenant_id = i.tenant_id
     and e.id = i.event_id
    left join lateral public.event_access_account_name(i.created_by) granter on true
   where i.tenant_id = (select public.current_tenant_id())
     and public.has_permission('administration', 'manage')
   order by 5 desc, 12;
$$;

comment on function public.list_tenant_event_access() is
  'Every per-event access grant and pending invite in the current tenant (#1992), with its event and the grantee''s and granter''s names, for Administration > Users. administration: manage only; empty for anyone else. Security definer by design (#887), as list_event_access(): names come from auth.users. Isolation is tenant_id = current_tenant_id().';

revoke all on function public.list_tenant_event_access() from public, anon;
grant execute on function public.list_tenant_event_access() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Staging an invite for an address that already has an account
-- ---------------------------------------------------------------------------

drop policy "pending_event_access_grants insert" on public.pending_event_access_grants;

create policy "pending_event_access_grants insert" on public.pending_event_access_grants
  for insert to authenticated
  with check (
    tenant_id = (select public.current_tenant_id())
    and public.has_permission('administration', 'manage')
  );
