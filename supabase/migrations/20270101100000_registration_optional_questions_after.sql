-- #2017: the optional questions about a person move to after registering.
--
-- "Have you been to one of our events before?" (#1259) and the profile
-- questions (#1744) sat among the fields needed to hold a spot. They are now
-- asked on the success screen, where they can be skipped. An organization that
-- needs the answers for planning can keep them on the form.
--
-- THE SETTING. `registration.profile_questions_on_form` in app_settings, a JSON
-- boolean. No row means off: the questions come after.
--
-- SAVING AFTERWARDS. The profile questions already have
-- save_registrant_person_answers(), where the registration id is the
-- credential for a day. `attended_before` gets the same, below. The id is a
-- random uuid handed only to the browser that registered, and neither the
-- result nor an error says anything about the person it matched.

-- ---------------------------------------------------------------------------
-- 1. The setting
-- ---------------------------------------------------------------------------

-- 20261023160200's view with one more column, appended so `create or replace`
-- keeps the grants.
create or replace view public.public_registration_settings as
select coalesce(
         (select (s.value)::boolean
            from public.app_settings s
           where s.tenant_id = t.id
             and s.key = 'registration.asks_about_minors'
             and jsonb_typeof(s.value) = 'boolean'),
         true
       ) as asks_about_minors,
       coalesce(
         (select (s.value)::boolean
            from public.app_settings s
           where s.tenant_id = t.id
             and s.key = 'registration.requires_instagram'
             and jsonb_typeof(s.value) = 'boolean'),
         false
       ) as requires_instagram,
       coalesce(
         (select array_agg((e #>> '{}')::uuid)
            from public.app_settings s, jsonb_array_elements(s.value) e
           where s.tenant_id = t.id
             and s.key = 'registration.service_area'
             and jsonb_typeof(s.value) = 'array'),
         '{}'
       ) as service_area,
       coalesce(
         (select (s.value)::boolean
            from public.app_settings s
           where s.tenant_id = t.id
             and s.key = 'registration.profile_questions_on_form'
             and jsonb_typeof(s.value) = 'boolean'),
         false
       ) as profile_questions_on_form
  from public.tenants t
 where t.id = public.public_tenant_id();

comment on view public.public_registration_settings is
  'The resolved tenant''s registration settings for the public form: whether it asks about under-18s (#1416, true unless turned off), whether it requires an Instagram handle or a preferred contact (#1647, false unless turned on), the place ids of its service area (#1699, empty unless set), and whether the optional questions about the person are on the form rather than after it (#2017, false unless turned on). Security definer by design (#887): app_settings has no anon policy. Isolation is t.id = public_tenant_id().';

alter view public.public_registration_settings set (security_barrier = true);

create function public.registration_profile_questions_on_form()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select case
    when public.has_permission('events', 'manage') then coalesce(
      (select (s.value)::boolean
         from public.app_settings s
        where s.tenant_id = (select public.current_tenant_id())
          and s.key = 'registration.profile_questions_on_form'
          and jsonb_typeof(s.value) = 'boolean'),
      false
    )
  end;
$$;

comment on function public.registration_profile_questions_on_form() is
  'Whether the current tenant asks the optional questions about a person on the registration form rather than after it (#2017), or null when the caller may not change it. Security definer by design (#887): app_settings'' select policy requires one of six manage permissions. Isolation is current_tenant_id().';

revoke execute on function public.registration_profile_questions_on_form() from public, anon;
grant execute on function public.registration_profile_questions_on_form() to authenticated;

create function public.set_registration_profile_questions_on_form(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.current_tenant_id();
begin
  if not public.has_permission('events', 'manage') or v_tenant_id is null then
    raise exception 'PERMISSION_DENIED';
  end if;

  if p_enabled is null then
    raise exception 'INVALID_SETTING';
  end if;

  insert into public.app_settings (tenant_id, key, value, updated_by)
  values (v_tenant_id, 'registration.profile_questions_on_form', to_jsonb(p_enabled), auth.uid())
  on conflict (tenant_id, key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = now();
end;
$$;

comment on function public.set_registration_profile_questions_on_form(boolean) is
  'Puts the current tenant''s optional questions about a person on the registration form, or after it (#2017). Gated on events:manage. Audit-logged by the app_settings trigger.';

revoke execute on function public.set_registration_profile_questions_on_form(boolean) from public, anon;
grant execute on function public.set_registration_profile_questions_on_form(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. "Have you been before?", after registering
-- ---------------------------------------------------------------------------

create function public.save_registrant_attended_before(
  p_registration_id uuid,
  p_attended_before boolean,
  p_ip_address inet default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid := public.public_tenant_id();
begin
  if not public.check_rate_limit('save_registrant_attended_before', p_ip_address, 8, interval '15 minutes') then
    raise exception 'RATE_LIMITED';
  end if;

  -- Unanswered is its own state, and never overwrites an answer.
  if p_attended_before is null then
    return;
  end if;

  if not public.module_enabled_for_tenant(v_tenant_id, 'events') then
    raise exception 'SECTION_UNAVAILABLE';
  end if;

  update public.event_registrations
     set attended_before = p_attended_before
   where id = p_registration_id
     and tenant_id = v_tenant_id
     and created_at > now() - interval '1 day';

  if not found then
    raise exception 'REGISTRATION_UNAVAILABLE';
  end if;
end;
$$;

comment on function public.save_registrant_attended_before(uuid, boolean, inet) is
  '"Have you been to one of our events before?" answered after registering (#2017), for a registration under a day old on the resolved tenant: the registration id is the credential, as for save_registrant_person_answers().';

revoke execute on function public.save_registrant_attended_before(uuid, boolean, inet) from public;
grant execute on function public.save_registrant_attended_before(uuid, boolean, inet) to anon, authenticated;
