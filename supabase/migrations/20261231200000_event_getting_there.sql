-- #2016: carpool, opened by staff, and which question it is.
--
-- Registration asks how people are getting there on a step of its own: the
-- partner ride (#2004), making their own way, or the carpool options. Until now
-- a carpool question was an ordinary registration question (#1501) that nothing
-- could tell from any other, and it was asked as soon as it was saved. An
-- organization that wants to fill its bus first needs to hold it back.
--
-- WHICH QUESTION. `events.carpool_question_id` names one of the event's
-- single-choice questions, and `carpool_own_way_option_id` its option that means
-- "no thanks, I'll make my own way": the form shows that option as "I'll get
-- there myself", and answers with it for somebody who takes the ride. Both are
-- null on an event that names none, whose questions are asked where they were.
--
-- OPEN OR CLOSED. `events.carpool_open`, only ever changed by staff: a freed
-- ride seat reopening or closing it would flip it back and forth. True by
-- default, so every existing event asks what it asked before. Closed, the
-- question and the ones that follow from it are neither shown nor required, on
-- the form, the public API and a registrant's own answers. Somebody who answered
-- before it closed keeps their answer and can still change it. Staff recording
-- answers are not held to it, as they are not held to `required`.
--
--   1. The columns, and the checks standing in for a foreign key.
--   2. hidden_carpool_questions(): what a closed event leaves out.
--   3. The readers and the validator that leave it out.
--   4. The registrant's carpool card and reminder, silent while it is closed.
--   5. Existing events whose carpool question can be told for certain.

-- ---------------------------------------------------------------------------
-- 1. The columns
-- ---------------------------------------------------------------------------

alter table public.events
  add column carpool_open boolean not null default true,
  add column carpool_question_id uuid,
  add column carpool_own_way_option_id uuid,
  add constraint events_carpool_question_pair
    check ((carpool_question_id is null) = (carpool_own_way_option_id is null));

comment on column public.events.carpool_open is
  'Whether registrants are offered carpools (#2016). Set by staff, never automatically. False hides carpool_question_id and the questions that follow from it, and the carpool cost notice.';
comment on column public.events.carpool_question_id is
  'The single-choice registration question that asks about carpooling (#2016), asked on the form''s "Getting there" step. Null: none named. Not a foreign key, for carpool_seats_question_id''s reason (PGRST201); triggers keep it true.';
comment on column public.events.carpool_own_way_option_id is
  'The option of carpool_question_id that means making their own way (#2016): shown as "I''ll get there myself", and the answer given for somebody who takes the partner ride.';

create function public.carpool_question_usable(
  p_question public.event_registration_questions,
  p_own_way_option_id uuid
) returns boolean
language sql
immutable
set search_path = public
as $$
  select p_question.kind = 'single_choice'
     and p_question.show_if is null
     and not p_question.allow_other
     and p_question.archived_at is null
     and exists (
       select 1 from jsonb_array_elements(p_question.options) o
        where o ->> 'id' = p_own_way_option_id::text
          and coalesce(o -> 'archived', 'false'::jsonb) <> 'true'::jsonb
     );
$$;

comment on function public.carpool_question_usable(public.event_registration_questions, uuid) is
  'Whether a question can be an event''s carpool question (#2016): a live single choice asked of everybody, without "Other", still offering the own-way option. Internal.';

revoke execute on function public.carpool_question_usable(public.event_registration_questions, uuid)
  from public, anon, authenticated;

create function public.events_carpool_question_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.carpool_question_id is not null and not exists (
    select 1
      from public.event_registration_questions q
     where q.id = new.carpool_question_id
       and q.event_id = new.id
       and q.tenant_id = new.tenant_id
       and public.carpool_question_usable(q, new.carpool_own_way_option_id)
  ) then
    raise exception 'CARPOOL_QUESTION_INVALID';
  end if;
  return new;
end;
$$;

create trigger events_carpool_question_check
  before insert or update of carpool_question_id, carpool_own_way_option_id on public.events
  for each row execute function public.events_carpool_question_check();

-- Removing the question clears the pointer. An edit that would leave it unusable
-- is refused instead: clearing it there would ask a closed event's carpool
-- question again without anybody having opened it.
create function public.event_registration_questions_keep_carpool()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_own_way uuid;
begin
  select e.carpool_own_way_option_id into v_own_way
    from public.events e
   where e.carpool_question_id = old.id
     and e.tenant_id = old.tenant_id;
  if not found then
    return null;
  end if;

  if tg_op = 'DELETE' or new.archived_at is not null then
    update public.events
       set carpool_question_id = null,
           carpool_own_way_option_id = null
     where carpool_question_id = old.id
       and tenant_id = old.tenant_id;
  elsif not public.carpool_question_usable(new, v_own_way) then
    raise exception 'CARPOOL_QUESTION_IN_USE';
  end if;
  return null;
end;
$$;

create trigger event_registration_questions_keep_carpool
  after update of archived_at, kind, options, show_if, allow_other or delete
  on public.event_registration_questions
  for each row execute function public.event_registration_questions_keep_carpool();

revoke execute on function
  public.events_carpool_question_check(),
  public.event_registration_questions_keep_carpool()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. What a closed event leaves out
-- ---------------------------------------------------------------------------

create function public.hidden_carpool_questions(
  p_event_id uuid,
  p_registration_id uuid default null
) returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_root uuid;
  v_hidden uuid[];
  v_question record;
begin
  select e.carpool_question_id into v_root
    from public.events e
   where e.id = p_event_id and not e.carpool_open;

  if v_root is null or exists (
    select 1 from public.event_registration_answers a
     where a.registration_id = p_registration_id
       and a.question_id = v_root
  ) then
    return '{}';
  end if;

  v_hidden := array[v_root];
  -- In order, since a condition names only earlier questions. One with another
  -- way to be shown stays.
  for v_question in
    select q.id, coalesce(q.show_if -> 'any', jsonb_build_array(q.show_if)) as clauses
      from public.event_registration_questions q
     where q.event_id = p_event_id
       and q.archived_at is null
       and q.show_if is not null
     order by q.sort_order, q.created_at
  loop
    if not exists (
      select 1 from jsonb_array_elements(v_question.clauses) c
       where not ((c ->> 'question_id')::uuid = any (v_hidden))
    ) then
      v_hidden := v_hidden || v_question.id;
    end if;
  end loop;
  return v_hidden;
end;
$$;

comment on function public.hidden_carpool_questions(uuid, uuid) is
  'The questions an event with carpool closed does not ask (#2016): its carpool question and those shown only because of an answer to it. Empty while open, where no question is named, and for a registration that answered it before. Ids only; callable by anon because public_event_registration_questions calls it.';

revoke execute on function public.hidden_carpool_questions(uuid, uuid) from public;
grant execute on function public.hidden_carpool_questions(uuid, uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The readers and the validator
-- ---------------------------------------------------------------------------

-- Each is its last definition with only the carpool lines added.

create or replace view public.public_event_registration_questions with (security_barrier = true) as
select q.id, q.event_id, q.kind, q.prompt, q.help, q.required, q.sort_order,
       q.options, q.min_value, q.max_value, q.show_if, q.place_granularity,
       q.place_allow_other, q.allow_other
  from public.event_registration_questions q
  join public.events e on e.id = q.event_id and e.tenant_id = q.tenant_id
 where ((e.visibility = 'public' and e.status = 'published') or public.event_previewed(e.id))
   and q.archived_at is null
   and q.tenant_id = public.public_tenant_id()
   and not (q.id = any (public.hidden_carpool_questions(e.id)));

CREATE OR REPLACE FUNCTION public.apply_registration_answers(p_tenant_id uuid, p_event_id uuid, p_registration_id uuid, p_answers jsonb, p_required boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_answers jsonb := '{}'::jsonb;
  v_previous jsonb;
  v_shown jsonb := '{}'::jsonb;
  v_question record;
  v_answer record;
  v_hidden uuid[] := '{}';
begin
  if p_answers is not null and jsonb_typeof(p_answers) <> 'null' then
    if jsonb_typeof(p_answers) <> 'object' then
      raise exception 'EVENT_ANSWERS_INVALID';
    end if;
    -- Keys compared as lower-case text, so a malformed key is a refusal
    -- rather than a cast error.
    select coalesce(jsonb_object_agg(lower(key), value), '{}'::jsonb)
      into v_answers
      from jsonb_each(p_answers);
  end if;

  if exists (
    select 1
      from jsonb_object_keys(v_answers) as k(key)
      left join public.event_registration_questions q
        on q.id::text = k.key
       and q.event_id = p_event_id
       and q.tenant_id = p_tenant_id
       and q.archived_at is null
     where q.id is null
  ) then
    raise exception 'EVENT_ANSWERS_INVALID';
  end if;

  -- What this registration chose before: an archived option stays valid for
  -- an answer that already had it, so re-saving the answers keeps it.
  select coalesce(jsonb_object_agg(a.question_id::text, a.value), '{}'::jsonb)
    into v_previous
    from public.event_registration_answers a
   where a.registration_id = p_registration_id
     and a.tenant_id = p_tenant_id
     and a.question_id is not null;

  -- #2016: not asked while carpool is closed. Staff may still record it.
  if p_required then
    v_hidden := public.hidden_carpool_questions(p_event_id, p_registration_id);
    -- A page opened before it closed: said, rather than a carpool request
    -- quietly dropped. Making their own way is what they get anyway.
    if exists (
      select 1 from public.events e
       where e.id = p_event_id
         and e.carpool_question_id = any (v_hidden)
         and coalesce(v_answers -> e.carpool_question_id::text, 'null'::jsonb)
             not in ('null'::jsonb, to_jsonb(e.carpool_own_way_option_id::text))
    ) then
      raise exception 'CARPOOL_CLOSED';
    end if;
  end if;

  delete from public.event_registration_answers a
   using public.event_registration_questions q
   where a.registration_id = p_registration_id
     and a.tenant_id = p_tenant_id
     and q.id = a.question_id
     and q.archived_at is null;

  for v_question in
    select q.*
      from public.event_registration_questions q
     where q.event_id = p_event_id
       and q.tenant_id = p_tenant_id
       and q.archived_at is null
     order by q.sort_order, q.created_at
  loop
    continue when v_question.id = any (v_hidden);
    -- #1742: shown when any clause holds over the shown earlier answers.
    if not public.question_shown(v_question.show_if, v_shown) then
      continue;
    end if;

    select * into v_answer
      from public.question_answer_value(
        v_question.kind, v_question.options, v_question.allow_other,
        v_question.min_value, v_question.max_value,
        v_question.place_granularity, v_question.place_allow_other,
        v_answers -> (v_question.id::text),
        v_previous -> (v_question.id::text),
        'EVENT_ANSWERS_INVALID'
      );

    if v_answer.value is null then
      if v_question.required and p_required then
        raise exception 'EVENT_ANSWERS_REQUIRED';
      end if;
      continue;
    end if;

    insert into public.event_registration_answers
      (tenant_id, registration_id, question_id, kind, prompt_as_shown, sort_order, value, answer_text)
    values
      (p_tenant_id, p_registration_id, v_question.id, v_question.kind, v_question.prompt,
       v_question.sort_order, v_answer.value, v_answer.answer_text);
    v_shown := v_shown || jsonb_build_object(v_question.id::text, v_answer.value);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_registration_questions(p_registration_id uuid)
 RETURNS TABLE(question_id uuid, kind text, prompt text, help text, required boolean, options jsonb, min_value integer, max_value integer, show_if jsonb, place_granularity text, place_allow_other boolean, allow_other boolean, value jsonb, answer_text text, editable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    q.id,
    q.kind,
    q.prompt,
    q.help,
    q.required,
    q.options,
    q.min_value,
    q.max_value,
    q.show_if,
    q.place_granularity,
    q.place_allow_other,
    q.allow_other,
    mine.value,
    mine.answer_text,
    r.cancelled_at is null
      and coalesce(e.ends_at, e.starts_at + interval '1 day') > now()
  from public.event_registrations r
  join public.events e on e.id = r.event_id and e.tenant_id = r.tenant_id
  join public.event_registration_questions q
    on q.event_id = e.id and q.tenant_id = e.tenant_id and q.archived_at is null
  left join public.event_registration_answers mine
    on mine.registration_id = r.id and mine.question_id = q.id
  where r.id = p_registration_id
    and r.person_id = public.my_constituent_person_id('events')
    and not (q.id = any (public.hidden_carpool_questions(e.id, r.id)))
  order by q.sort_order, q.created_at;
$function$;

CREATE OR REPLACE FUNCTION public.get_registration_answer_request(p_token_hash text, p_ip_address inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_request record;
  v_result jsonb;
begin
  if not public.check_rate_limit('get_registration_answer_request', p_ip_address, 30, interval '15 minutes') then
    raise exception 'Too many attempts. Please try again later.';
  end if;

  select * into v_request
    from public.resolve_registration_answer_request(p_token_hash, false);

  select jsonb_build_object(
           'event_id', e.id,
           'event_name', e.name,
           'first_name', nullif(split_part(btrim(reg.name), ' ', 1), ''),
           'expires_at', a.expires_at,
           'questions', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'question_id', q.id,
                      'kind', q.kind,
                      'prompt', q.prompt,
                      'help', q.help,
                      'required', q.required,
                      'options', q.options,
                      'min_value', q.min_value,
                      'max_value', q.max_value,
                      'show_if', q.show_if,
                      'place_granularity', q.place_granularity,
                      'place_allow_other', q.place_allow_other,
                      'allow_other', q.allow_other,
                      'value', ans.value,
                      'answer_text', ans.answer_text
                    ) order by q.sort_order, q.created_at)
               from public.event_registration_questions q
               left join public.event_registration_answers ans
                 on ans.registration_id = reg.id and ans.question_id = q.id
              where q.event_id = e.id
                and q.tenant_id = e.tenant_id
                and q.archived_at is null
                and not (q.id = any (public.hidden_carpool_questions(e.id, reg.id)))
           ), '[]'::jsonb),
           -- #1647
           'contact', case
             when public.tenant_requires_instagram(reg.tenant_id) then
               jsonb_build_object(
                 'instagram_handle', reg.instagram_handle,
                 'has_no_instagram', reg.has_no_instagram,
                 'preferred_contact_method', reg.preferred_contact_method
               )
           end
         )
    into v_result
    from public.event_registration_answer_requests a
    join public.event_registrations reg
      on reg.id = a.registration_id and reg.tenant_id = a.tenant_id
    join public.events e
      on e.id = reg.event_id and e.tenant_id = reg.tenant_id
   where a.id = v_request.request_id;

  return v_result;
end;
$function$;

-- Appended at the end, as `create or replace view` requires; everything else is
-- 20261211100000's, unchanged.
create or replace view public.public_events with (security_barrier = true) as
select id, name, location, starts_at, ends_at, timezone, description, capacity,
       registration_enabled, registration_deadline, flier_url,
       carpools_enabled, carpool_cost_notice, minimum_age,
       asks_profile_questions, requires_waiver, shows_photo_notice,
       case when giving_open then giving_url end as giving_url,
       case when giving_open then giving_provider_label end as giving_provider_label,
       case when giving_open then giving_goal end as giving_goal,
       case when giving_open then giving_ends_on end as giving_ends_on,
       carpool_open, carpool_question_id, carpool_own_way_option_id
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

-- ---------------------------------------------------------------------------
-- 4. The registrant's carpool card and reminder
-- ---------------------------------------------------------------------------

-- "You haven't been placed in a car yet" is only true of an event offering
-- carpools. Somebody already in a car keeps their card.

CREATE OR REPLACE FUNCTION public.my_registration_carpool(p_registration_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when e.carpools_enabled
              and (e.carpool_open or public.carpool_assignment_card(r.id) is not null) then
           jsonb_build_object(
             'car', public.carpool_assignment_card(r.id),
             'notice', e.carpool_cost_notice
           )
         end
    from public.event_registrations r
    join public.events e on e.id = r.event_id and e.tenant_id = r.tenant_id
   where r.id = p_registration_id
     and r.cancelled_at is null
     and r.person_id = public.my_constituent_person_id('events');
$function$;

CREATE OR REPLACE FUNCTION public.registration_carpool_by_token(p_token_hash text, p_ip_address inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_request record;
  v_result jsonb;
begin
  if not public.check_rate_limit('registration_carpool_by_token', p_ip_address, 30, interval '15 minutes') then
    raise exception 'Too many attempts. Please try again later.';
  end if;

  -- LINK_INVALID for anything unknown, expired, superseded, cancelled or
  -- another tenant's.
  select * into v_request
    from public.resolve_registration_answer_request(p_token_hash, false);

  select case when e.carpools_enabled
              and (e.carpool_open or public.carpool_assignment_card(v_request.registration_id) is not null) then
           jsonb_build_object(
             'car', public.carpool_assignment_card(v_request.registration_id),
             'notice', e.carpool_cost_notice
           )
         end
    into v_result
    from public.events e
   where e.id = v_request.event_id
     and e.tenant_id = v_request.tenant_id;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.event_reminder_message(p_registration_id uuid)
 RETURNS TABLE(registration_id uuid, tenant_id uuid, event_id uuid, name text, email text, person_id uuid, event_name text, starts_at timestamp with time zone, ends_at timestamp with time zone, timezone text, location text, reminder_intro text, carpools_enabled boolean, car jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select r.id, r.tenant_id, r.event_id, r.name, btrim(r.email), r.person_id,
         e.name, e.starts_at, e.ends_at, e.timezone, e.location,
         e.reminder_intro,
         e.carpools_enabled
           and (e.carpool_open or public.carpool_assignment_card(r.id) is not null),
         case when e.carpools_enabled
              then public.carpool_assignment_card(r.id) end
    from public.event_registrations r
    join public.events e on e.id = r.event_id and e.tenant_id = r.tenant_id
   where r.id = p_registration_id
     and r.cancelled_at is null and not r.is_test
     and nullif(btrim(coalesce(r.email, '')), '') is not null;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Existing events
-- ---------------------------------------------------------------------------

-- An event that takes its seats from a question asks it only of people who
-- answered another one: that is its carpool question. The option nothing
-- follows from is the "no thanks". Set only where both are the only candidate;
-- everywhere else staff choose, and the form is as it was until they do.
alter table public.events
  disable trigger set_updated_at,
  disable trigger audit_log_row;

with candidates as (
  select e.id as event_id, root.id as question_id, (o ->> 'id')::uuid as option_id,
         count(*) over (partition by e.id) as candidates
    from public.events e
    join public.event_registration_questions seats
      on seats.id = e.carpool_seats_question_id and seats.tenant_id = e.tenant_id
    cross join lateral jsonb_array_elements(
      coalesce(seats.show_if -> 'any', jsonb_build_array(seats.show_if))) seat_clause
    join public.event_registration_questions root
      on root.id::text = seat_clause ->> 'question_id'
     and root.event_id = e.id and root.tenant_id = e.tenant_id
    cross join lateral jsonb_array_elements(root.options) o
   where e.carpools_enabled
     and public.carpool_question_usable(root, (o ->> 'id')::uuid)
     and not exists (
       select 1
         from public.event_registration_questions f
         cross join lateral jsonb_array_elements(
           coalesce(f.show_if -> 'any', jsonb_build_array(f.show_if))) c
        where f.event_id = e.id and f.tenant_id = e.tenant_id
          and f.archived_at is null
          and f.show_if is not null
          and c ->> 'question_id' = root.id::text
          and c -> 'option_ids' ? (o ->> 'id')
     )
)
update public.events e
   set carpool_question_id = c.question_id,
       carpool_own_way_option_id = c.option_id
  from candidates c
 where c.event_id = e.id
   and c.candidates = 1;

alter table public.events
  enable trigger set_updated_at,
  enable trigger audit_log_row;
