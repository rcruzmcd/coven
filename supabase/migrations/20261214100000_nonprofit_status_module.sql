-- #1988: nonprofit status tracking becomes a module a tenant can turn off.
--
-- Governance -> Nonprofit Status was gated by the `governance` resource, so the
-- only way to hide it was to hide all of Governance. Not every tenant is a
-- nonprofit, and a nonprofit that has finished forming has no use for the
-- formation checklist. It gets its own module and its own resource, and the
-- milestones' row-level policies move onto that resource -- so switching the
-- module off empties the page, the dashboard counts, Governance's open work and
-- the meeting context pack together, rather than only dropping a nav entry.

-- ---------------------------------------------------------------------------
-- 1. The module
-- ---------------------------------------------------------------------------

-- On by default and for every plan: nobody's portal changes on the way in.
-- sort_order 112 puts it directly after governance (110).
insert into public.modules (key, label, description, sort_order, default_enabled, is_core) values
  ('nonprofit_status', 'Nonprofit Status',
   'The nonprofit formation and status checklist: incorporation, tax exemption and state registration milestones.',
   112, true, false);

-- Seeded for all three plans so provision_tenant(), which reads this table,
-- keeps giving a new tenant a complete set of rows.
insert into public.plan_modules (plan, module_key, enabled)
select p.plan, 'nonprofit_status', true
from (values ('internal'), ('demo'), ('white_label')) as p(plan);

update public.modules
set description = 'Board meetings and resolutions, bylaws, policies, and the partnership and grant pipelines.'
where key = 'governance';

-- ---------------------------------------------------------------------------
-- 2. The resource
-- ---------------------------------------------------------------------------

insert into public.resources (key, section, label, description, sort_order, module_key) values
  ('nonprofit_status', 'Governance', 'Nonprofit status',
   'The nonprofit formation and status milestones',
   111, 'nonprofit_status');

-- Mirrors each role's governance level, every tenant's roles: until now these
-- rows were governance, and nobody's access changes on the way in.
insert into public.role_permissions (role_id, resource_id, level)
select r.id, res.id, coalesce(gov.level, 'none')
from public.roles r
cross join public.resources res
left join lateral (
  select rp.level
    from public.role_permissions rp
    join public.resources x on x.id = rp.resource_id
   where rp.role_id = r.id and x.key = 'governance'
) gov on true
where res.key = 'nonprofit_status';

-- ---------------------------------------------------------------------------
-- 3. The policies
-- ---------------------------------------------------------------------------

-- Recreated rather than altered: alter policy replaces the whole expression,
-- and each one also carries the tenant predicate (20260906010000) that the
-- isolation catalog test requires of every policy on a tenant table.
drop policy "nonprofit_status_milestones select" on public.nonprofit_status_milestones;
drop policy "nonprofit_status_milestones insert" on public.nonprofit_status_milestones;
drop policy "nonprofit_status_milestones update" on public.nonprofit_status_milestones;
drop policy "nonprofit_status_milestones delete" on public.nonprofit_status_milestones;

create policy "nonprofit_status_milestones select" on public.nonprofit_status_milestones
  for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and public.has_permission('nonprofit_status', 'view'));
create policy "nonprofit_status_milestones insert" on public.nonprofit_status_milestones
  for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id())
              and public.has_permission('nonprofit_status', 'manage'));
create policy "nonprofit_status_milestones update" on public.nonprofit_status_milestones
  for update to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and public.has_permission('nonprofit_status', 'manage'))
  with check (tenant_id = (select public.current_tenant_id())
              and public.has_permission('nonprofit_status', 'manage'));
create policy "nonprofit_status_milestones delete" on public.nonprofit_status_milestones
  for delete to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and public.has_permission('nonprofit_status', 'manage'));
