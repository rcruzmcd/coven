-- #2022: answering profile questions after registering no longer reveals
-- whether the person already had answers.
--
-- The registration id is the credential there, and anybody can register with
-- somebody else's email. apply_person_answers() let a stored answer satisfy a
-- required question, so leaving one out succeeded for a person with an answer
-- and failed for one without. For p_via = 'registration', whether a call is
-- refused now depends only on what was sent:
--
--   * `required` is not enforced. The questions are optional, and the site's
--     forms still check it before sending.
--   * Every answer sent is validated, shown or not, since a stored answer can
--     decide what is shown.
--   * An archived option is accepted from everybody, rather than only from a
--     person who had chosen it, whose own form still offers it.
--
-- /my/details and staff saves are unchanged. The body is 20261102120000's but
-- for those three places.

create or replace function public.apply_person_answers(
  p_tenant_id uuid,
  p_person_id uuid,
  p_answers jsonb,
  p_via text,
  p_staff boolean,
  p_registration_id uuid default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_answers jsonb := '{}'::jsonb;
  v_stored jsonb;
  v_shown jsonb := '{}'::jsonb;
  v_partial boolean := p_via = 'registration';
  v_event_id uuid;
  v_form uuid[];
  v_question record;
  v_answer record;
  v_given boolean;
begin
  if p_via not in ('registration', 'self', 'staff') then
    raise exception 'PERSON_ANSWERS_INVALID';
  end if;

  if p_answers is not null and jsonb_typeof(p_answers) <> 'null' then
    if jsonb_typeof(p_answers) <> 'object' then
      raise exception 'PERSON_ANSWERS_INVALID';
    end if;
    select coalesce(jsonb_object_agg(lower(key), value), '{}'::jsonb)
      into v_answers
      from jsonb_each(p_answers);
  end if;

  -- The step stays skippable: submitting nothing writes nothing.
  if v_partial and not exists (
    select 1 from jsonb_each(v_answers) e where jsonb_typeof(e.value) <> 'null'
  ) then
    return;
  end if;

  if p_via = 'registration' then
    select r.event_id into v_event_id
      from public.event_registrations r
     where r.id = p_registration_id
       and r.tenant_id = p_tenant_id
       and r.person_id = p_person_id;
    if v_event_id is null then
      raise exception 'PERSON_ANSWERS_INVALID';
    end if;
  end if;

  -- The questions this form has.
  select coalesce(array_agg(q.id), '{}') into v_form
    from public.person_questions q
   where q.tenant_id = p_tenant_id
     and q.archived_at is null
     and case p_via
           when 'staff' then true
           when 'self' then q.ask_on_my_details
           else q.ask_after_registration
                and (
                  not exists (select 1 from public.person_question_scopes s where s.question_id = q.id)
                  or exists (
                    select 1
                      from public.person_question_scopes s
                      join public.event_programs ep on ep.program_id = s.program_id
                     where s.question_id = q.id
                       and ep.event_id = v_event_id
                  )
                )
         end;

  if exists (
    select 1
      from jsonb_object_keys(v_answers) as k(key)
     where not (k.key = any (v_form::text[]))
  ) then
    raise exception 'PERSON_ANSWERS_INVALID';
  end if;

  select coalesce(jsonb_object_agg(a.question_id::text, a.value), '{}'::jsonb)
    into v_stored
    from public.person_answers a
   where a.person_id = p_person_id
     and a.tenant_id = p_tenant_id
     and a.question_id is not null;

  for v_question in
    select q.*, q.id = any (v_form) as on_form
      from public.person_questions q
     where q.tenant_id = p_tenant_id
       and q.archived_at is null
     order by q.sort_order, q.created_at
  loop
    -- Checked before asking whether it is shown: a stored answer can decide
    -- that, and must not decide whether a bad value is refused. The answer is
    -- passed as its own previous one, so an archived option is taken from
    -- everybody rather than only from whoever chose it before.
    if v_partial and v_question.on_form then
      perform public.question_answer_value(
        v_question.kind, v_question.options, v_question.allow_other,
        v_question.min_value, v_question.max_value,
        v_question.place_granularity, v_question.place_allow_other,
        v_answers -> (v_question.id::text),
        v_answers -> (v_question.id::text),
        'PERSON_ANSWERS_INVALID'
      );
    end if;

    -- Hidden: nothing stored outlives the answer that hid it.
    if not public.question_shown(v_question.show_if, v_shown) then
      if v_stored ? (v_question.id::text) then
        delete from public.person_answers
         where person_id = p_person_id and question_id = v_question.id;
      end if;
      continue;
    end if;

    v_given := v_question.on_form
               and (not v_partial
                    or coalesce(jsonb_typeof(v_answers -> (v_question.id::text)), 'null') <> 'null');

    if v_given then
      select * into v_answer
        from public.question_answer_value(
          v_question.kind, v_question.options, v_question.allow_other,
          v_question.min_value, v_question.max_value,
          v_question.place_granularity, v_question.place_allow_other,
          v_answers -> (v_question.id::text),
          case when v_partial
            then v_answers -> (v_question.id::text)
            else v_stored -> (v_question.id::text)
          end,
          'PERSON_ANSWERS_INVALID'
        );
      -- A blank on the form that is never pre-filled is no answer at all.
      v_given := not (v_partial and v_answer.value is null);
    end if;

    if not v_given then
      -- Off this form, or left blank on the form that is never pre-filled:
      -- the stored answer stands, and counts for the conditions after it.
      if v_stored ? (v_question.id::text) then
        v_shown := v_shown || jsonb_build_object(v_question.id::text, v_stored -> (v_question.id::text));
      elsif v_question.on_form and v_question.required and not p_staff and not v_partial then
        raise exception 'PERSON_ANSWERS_REQUIRED';
      end if;
      continue;
    end if;

    if v_answer.value is null then
      if v_question.required and not p_staff then
        raise exception 'PERSON_ANSWERS_REQUIRED';
      end if;
      if v_stored ? (v_question.id::text) then
        delete from public.person_answers
         where person_id = p_person_id and question_id = v_question.id;
      end if;
      continue;
    end if;

    -- An unchanged answer keeps its row, its date and its audit trail quiet.
    insert into public.person_answers as a
      (tenant_id, person_id, question_id, kind, value, answer_text, prompt_as_shown,
       answered_at, answered_via, registration_id)
    values
      (p_tenant_id, p_person_id, v_question.id, v_question.kind, v_answer.value,
       v_answer.answer_text, v_question.prompt, now(), p_via, p_registration_id)
    on conflict (person_id, question_id) do update
      set kind = excluded.kind,
          value = excluded.value,
          answer_text = excluded.answer_text,
          prompt_as_shown = excluded.prompt_as_shown,
          answered_at = excluded.answered_at,
          answered_via = excluded.answered_via,
          registration_id = excluded.registration_id
      where a.value is distinct from excluded.value
         or a.answer_text is distinct from excluded.answer_text;

    v_shown := v_shown || jsonb_build_object(v_question.id::text, v_answer.value);
  end loop;
end;
$$;

comment on function public.apply_person_answers(uuid, uuid, jsonb, text, boolean, uuid) is
  'Validates and stores a person''s answers to the tenant''s profile questions (#1743), with #1501''s shared rules. p_via (registration, self, staff) decides which questions the form has; on the never-pre-filled registration form an absent answer leaves the stored one, elsewhere it clears it. A question the answers hide loses its stored answer. required binds only for self, and whether a registration call is refused never depends on what is stored (#2022). Internal: called by the four write RPCs.';
