-- #1946: per-event switches for what registration asks.
--
-- Profile questions (#1409), the participant waiver (#686) and the
-- photo/video notice (#599, #1376) were each decided for the whole tenant: an
-- event could not leave one of them out. Three booleans on `events` now can.
-- All three default to true, so every existing event is unchanged.
--
--   asks_profile_questions  off: registration step 2 asks no profile
--                           questions, and apply_person_answers() takes none
--                           against a registration for this event
--   requires_waiver         off: no waiver is shown or required, and the
--                           registration stores null in waiver_version /
--                           waiver_accepted_at -- the column's "nothing was
--                           asked" -- and writes nothing on file for a
--                           signed-in registrant
--   shows_photo_notice      off: the photo paragraphs are not shown, so
--                           registering implies no photo agreement; any
--                           p_photo_consent that arrives is ignored, as it is
--                           where the tenant has written no paragraphs
--
-- The RPC parts below are enforcement, not presentation: the public form also
-- hides each block, but a client that still sends a waiver acceptance for an
-- event that takes none gets it ignored rather than recorded. Ignored, not
-- refused, as #1416 treats an answer to a question that was not asked.
--
-- The registration RPCs and apply_person_answers() are patched in place with
-- counted replacements, as 20261112100000 does, so their signatures, comments
-- and grants are untouched.

-- ---------------------------------------------------------------------------
-- 1. The columns
-- ---------------------------------------------------------------------------

alter table public.events
  add column asks_profile_questions boolean not null default true,
  add column requires_waiver boolean not null default true,
  add column shows_photo_notice boolean not null default true;

comment on column public.events.asks_profile_questions is
  'Whether registering for this event asks the tenant''s profile questions in step 2 (#1946). On by default; off, public_event_person_questions() returns none for the event and apply_person_answers() accepts none against its registrations.';
comment on column public.events.requires_waiver is
  'Whether registering for this event requires the tenant''s participant waiver, where one is in force (#1946). On by default; off, the waiver is neither shown nor recorded and the registration''s waiver columns stay null.';
comment on column public.events.shows_photo_notice is
  'Whether registering for this event shows the tenant''s photo/video paragraphs (events.photo_consent) (#1946). On by default; off, they are not shown and no photo answer is recorded.';

-- ---------------------------------------------------------------------------
-- 2. The registration RPCs
-- ---------------------------------------------------------------------------

do $patch$
declare
  v_fn text;
  v_def text;
  v_edits text[][];
  i integer;
  v_n integer;
begin
  foreach v_fn in array array['register_for_event', 'register_myself_for_event'] loop
    select pg_get_functiondef(p.oid) into strict v_def
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = v_fn;

    v_edits := array[
      array[
        'auto_assign_discount_codes, minimum_age' || E'\n',
        'auto_assign_discount_codes, minimum_age, requires_waiver, shows_photo_notice' || E'\n',
        '1'
      ],
      array[
        'public.resolved_photo_consent(v_tenant_id, p_photo_consent)',
        'public.resolved_photo_consent(v_tenant_id, case when v_event.shows_photo_notice then p_photo_consent end)',
        '1'
      ]
    ];

    if v_fn = 'register_for_event' then
      v_edits := v_edits || array[
        E'v_waiver_version := public.accepted_waiver_version(\n    v_tenant_id, p_waiver_accepted, p_waiver_version\n  );',
        E'-- #1946: an event that takes no waiver asks nothing and records null.\n  if v_event.requires_waiver then\n    v_waiver_version := public.accepted_waiver_version(\n      v_tenant_id, p_waiver_accepted, p_waiver_version\n    );\n  end if;',
        '1'
      ];
    else
      v_edits := v_edits || array[
        array[
          E'  if p_waiver_accepted is not true then\n',
          E'  -- #1946: an event that takes no waiver reads nothing on file and records null.\n  if v_event.requires_waiver and p_waiver_accepted is not true then\n',
          '1'
        ],
        array[
          E'  if v_waiver_version is null then\n    v_waiver_version := public.accepted_waiver_version(',
          E'  if v_event.requires_waiver and v_waiver_version is null then\n    v_waiver_version := public.accepted_waiver_version(',
          '1'
        ]
      ];
    end if;

    for i in 1 .. array_length(v_edits, 1) loop
      v_n := (length(v_def) - length(replace(v_def, v_edits[i][1], '')))
               / length(v_edits[i][1]);
      if v_n <> v_edits[i][3]::integer then
        raise exception '#1946: % matches of % in %, expected %',
          v_n, v_edits[i][1], v_fn, v_edits[i][3];
      end if;
      v_def := replace(v_def, v_edits[i][1], v_edits[i][2]);
    end loop;

    execute v_def;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 3. Profile questions
-- ---------------------------------------------------------------------------

do $patch$
declare
  v_def text;
  v_from constant text := E'else q.ask_after_registration\n';
  v_to constant text := E'else q.ask_after_registration\n'
    || E'                and exists (select 1 from public.events e\n'
    || E'                             where e.id = v_event_id and e.asks_profile_questions)\n';
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'apply_person_answers';

  if (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 then
    raise exception '#1946: expected one registration branch in apply_person_answers';
  end if;

  execute replace(v_def, v_from, v_to);
end
$patch$;

do $patch$
declare
  v_def text;
  v_from constant text := E'and e.registration_enabled\n';
  v_to constant text := E'and e.registration_enabled\n     and e.asks_profile_questions\n';
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'public_event_person_questions';

  if (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 then
    raise exception '#1946: expected one event join in public_event_person_questions';
  end if;

  execute replace(v_def, v_from, v_to);
end
$patch$;

-- ---------------------------------------------------------------------------
-- 4. The public view
-- ---------------------------------------------------------------------------

-- Appended at the end, as `create or replace view` requires; the filter is
-- 20261120100000's, unchanged.
create or replace view public.public_events with (security_barrier = true) as
select id, name, location, starts_at, ends_at, timezone, description, capacity,
       registration_enabled, registration_deadline, flier_url,
       carpools_enabled, carpool_cost_notice, minimum_age,
       asks_profile_questions, requires_waiver, shows_photo_notice
  from public.events
 where ((visibility = 'public' and status = 'published') or public.event_previewed(id))
   and tenant_id = public.public_tenant_id();
