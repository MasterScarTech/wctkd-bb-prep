-- World Class TKD Black Belt Prep App (v1). ADDITIVE ONLY: new bbprep_* tables, functions, triggers, and RLS.
-- Does not change staff-site tables, auth, Turnstile, 2-step, or any testing_* / leads_* objects.
-- Access uses the same rule as testing_my_schools() for the two TKD schools (read from the staff profiles table):
--   owner           -> Inverness and Hoover (school switcher)
--   head_instructor -> only the school(s) on profiles.schools (Inverness / Hoover)
--   everyone else (administrator, staff, disabled, no profile, signed out) -> nothing
-- No 2-step (aal2) requirement, same as the other example.com ops apps. Timezone: America/Chicago.
-- Idempotent: safe to run again.

create extension if not exists pgcrypto;

-- ---------- access helpers ----------
create or replace function public.bbprep_is_owner() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner');
$$;

create or replace function public.bbprep_my_schools() returns text[]
  language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when p.role = 'owner' then array['Inverness', 'Hoover']::text[]
      when p.role = 'head_instructor' then coalesce((
        select array_agg(s order by s) from unnest(coalesce(p.schools, '{}'::text[])) s
        where s in ('Inverness', 'Hoover')), '{}'::text[])
      else '{}'::text[]
    end
    from public.profiles p where p.id = auth.uid()
  ), '{}'::text[]);
$$;

create or replace function public.bbprep_school_ok(p_school text) returns boolean
  language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and coalesce(p_school = any (public.bbprep_my_schools()), false);
$$;

create or replace function public.bbprep_has_access() returns boolean
  language sql stable security definer set search_path = public as $$
  select cardinality(public.bbprep_my_schools()) > 0;
$$;

create or replace function public.bbprep_actor_name() returns text
  language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(trim(p.display_name), '') from public.profiles p where p.id = auth.uid()), 'Staff');
$$;

-- ---------- Dan tabs + form names (edit form names here; the app reads this table) ----------
create table if not exists public.bbprep_tabs (
  dan          smallint primary key check (dan between 1 and 4),
  label        text not null,
  entry_rank   text not null,      -- label of the Initial stage, and the Spark rank that enters this tab
  form1        text not null default 'Form 1',
  form2        text not null default 'Form 2',
  form3        text not null default 'Form 3',
  updated_at   timestamptz not null default now()
);
insert into public.bbprep_tabs (dan, label, entry_rank, form1, form2, form3) values
  (1, '1st Dan', 'Double Black Stripe', 'Pal Jang', 'Chil Jang', 'Yuk Jang'),
  (2, '2nd Dan', '1st Dan Level 6', 'Koryo', 'Moo-il Il Jang', 'Moo-il Ee Jang'),
  (3, '3rd Dan', '2nd Dan Level 9', 'Keumgang', 'Moo-il Sam Jang', 'Taeguk Chil Jang'),
  (4, '4th Dan', '3rd Dan Level 12', 'Taebaek', 'Moo-il Sah Jang', 'Taeguk Pal Jang')
on conflict (dan) do nothing;

-- ---------- students (one card = one entry; Spark re-entries always make a fresh card) ----------
create table if not exists public.bbprep_students (
  id                 uuid primary key default gen_random_uuid(),
  school             text not null check (school in ('Inverness', 'Hoover')),
  dan                smallint not null check (dan between 1 and 4) references public.bbprep_tabs(dan),
  student_name       text not null check (length(trim(student_name)) > 0),
  birthdate          date,
  entered_on         date not null default ((now() at time zone 'America/Chicago')::date),
  stage              text not null default 'initial'
                       check (stage in ('initial', 'maintenance', 'candidate', 'prep', 'tested')),
  form1              boolean not null default false,
  form2              boolean not null default false,
  form3              boolean not null default false,
  board_breaking     boolean not null default false,
  self_defense       boolean not null default false,
  eligible_test_date date,
  fee_paid           boolean not null default false,
  uniform_size       smallint check (uniform_size between 0 and 8),
  cert_name          text not null default '',
  belt_name          text not null default '',
  photo_taken        boolean not null default false,
  extras_ordered     text not null default '',
  source             text not null default 'manual' check (source in ('manual', 'spark')),
  spark_rank         text not null default '',
  spark_contact_id   text not null default '',
  archived           boolean not null default false,
  archived_at        timestamptz,
  archived_by        uuid,
  archived_by_name   text not null default '',
  created_at         timestamptz not null default now(),
  created_by         uuid default auth.uid(),
  updated_at         timestamptz not null default now(),
  updated_by         uuid default auth.uid()
);
create index if not exists bbprep_students_board_idx on public.bbprep_students (school, dan, archived, stage);

create table if not exists public.bbprep_notes (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references public.bbprep_students(id) on delete cascade,
  school           text not null check (school in ('Inverness', 'Hoover')),
  body             text not null check (length(trim(body)) > 0),
  kind             text not null default 'note' check (kind in ('note', 'system')),
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid(),
  created_by_name  text not null default ''
);
create index if not exists bbprep_notes_student_idx on public.bbprep_notes (student_id, created_at desc);

-- ---------- Spark intake (service role only; no browser access) ----------
create table if not exists public.bbprep_ingest_secrets (
  name        text primary key,
  token_hash  text not null,        -- sha256 hex of the webhook token; the token itself is never stored
  created_at  timestamptz not null default now()
);
create table if not exists public.bbprep_spark_locations (
  location_id text primary key,
  school      text not null check (school in ('Inverness', 'Hoover')),
  note        text not null default '',
  updated_at  timestamptz not null default now()
);
insert into public.bbprep_spark_locations (location_id, school, note) values
  ('1001', 'Inverness', 'Spark location id (same as the lead funnel)'),
  ('1002', 'Hoover', 'Spark location id (same as the lead funnel)')
on conflict (location_id) do nothing;
create table if not exists public.bbprep_ingest_pending (
  id          uuid primary key default gen_random_uuid(),
  reason      text not null,
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- ---------- triggers ----------
create or replace function public.bbprep_stage_label(p_stage text, p_dan smallint) returns text
  language sql stable security definer set search_path = public as $$
  select case p_stage
    when 'initial' then coalesce((select t.entry_rank from public.bbprep_tabs t where t.dan = p_dan), 'Initial')
    when 'maintenance' then 'Eligible for Maintenance Testing'
    when 'candidate' then 'Candidate'
    when 'prep' then 'Prep Class'
    when 'tested' then 'Tested'
    else coalesce(p_stage, '')
  end;
$$;

create or replace function public.bbprep_notes_before() returns trigger
  language plpgsql set search_path = public as $$
declare v_school text;
begin
  select school into v_school from public.bbprep_students where id = new.student_id;
  if v_school is null then raise exception 'Unknown student'; end if;
  new.school := v_school;
  new.body := trim(new.body);
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := auth.uid();
    if auth.uid() is not null or trim(coalesce(new.created_by_name, '')) = '' then
      new.created_by_name := public.bbprep_actor_name();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists bbprep_notes_before on public.bbprep_notes;
create trigger bbprep_notes_before before insert or update on public.bbprep_notes
  for each row execute function public.bbprep_notes_before();

create or replace function public.bbprep_students_before() returns trigger
  language plpgsql set search_path = public as $$
begin
  new.student_name := regexp_replace(trim(new.student_name), '\s+', ' ', 'g');
  new.cert_name := trim(coalesce(new.cert_name, ''));
  new.belt_name := trim(coalesce(new.belt_name, ''));
  new.extras_ordered := trim(coalesce(new.extras_ordered, ''));
  if new.archived then
    if tg_op = 'INSERT' or not old.archived then
      new.archived_at := now();
      new.archived_by := auth.uid();
      new.archived_by_name := public.bbprep_actor_name();
    end if;
  else
    new.archived_at := null; new.archived_by := null; new.archived_by_name := '';
  end if;
  if tg_op = 'UPDATE' then
    new.id := old.id; new.created_at := old.created_at; new.created_by := old.created_by;
    new.source := old.source; new.spark_rank := old.spark_rank; new.spark_contact_id := old.spark_contact_id;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists bbprep_students_before on public.bbprep_students;
create trigger bbprep_students_before before insert or update on public.bbprep_students
  for each row execute function public.bbprep_students_before();

-- security definer so the history note (kind = 'system') can be written; browsers may only insert kind = 'note'.
create or replace function public.bbprep_students_after() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if old.stage is distinct from new.stage then
    insert into public.bbprep_notes (student_id, school, body, kind)
    values (new.id, new.school, 'Moved from ' || public.bbprep_stage_label(old.stage, old.dan) || ' to '
      || public.bbprep_stage_label(new.stage, new.dan) || '.', 'system');
  end if;
  if old.dan is distinct from new.dan or old.school is distinct from new.school then
    insert into public.bbprep_notes (student_id, school, body, kind)
    values (new.id, new.school, 'Moved to ' || new.school || ' · Dan tab ' || new.dan || '.', 'system');
  end if;
  if (not old.archived) and new.archived then
    insert into public.bbprep_notes (student_id, school, body, kind)
    values (new.id, new.school, 'Archived from ' || public.bbprep_stage_label(new.stage, new.dan) || '.', 'system');
  elsif old.archived and not new.archived then
    insert into public.bbprep_notes (student_id, school, body, kind)
    values (new.id, new.school, 'Restored to the board in ' || public.bbprep_stage_label(new.stage, new.dan) || '.', 'system');
  end if;
  return new;
end $$;
drop trigger if exists bbprep_students_after on public.bbprep_students;
create trigger bbprep_students_after after update on public.bbprep_students
  for each row execute function public.bbprep_students_after();

-- ---------- RLS ----------
alter table public.bbprep_tabs enable row level security;
alter table public.bbprep_students enable row level security;
alter table public.bbprep_notes enable row level security;
alter table public.bbprep_ingest_secrets enable row level security;
alter table public.bbprep_spark_locations enable row level security;
alter table public.bbprep_ingest_pending enable row level security;

drop policy if exists bbprep_tabs_select on public.bbprep_tabs;
drop policy if exists bbprep_tabs_update on public.bbprep_tabs;
create policy bbprep_tabs_select on public.bbprep_tabs for select to authenticated using (public.bbprep_has_access());
create policy bbprep_tabs_update on public.bbprep_tabs for update to authenticated
  using (public.bbprep_is_owner()) with check (public.bbprep_is_owner());

drop policy if exists bbprep_students_select on public.bbprep_students;
drop policy if exists bbprep_students_insert on public.bbprep_students;
drop policy if exists bbprep_students_update on public.bbprep_students;
drop policy if exists bbprep_students_delete on public.bbprep_students;
create policy bbprep_students_select on public.bbprep_students for select to authenticated using (public.bbprep_school_ok(school));
create policy bbprep_students_insert on public.bbprep_students for insert to authenticated with check (public.bbprep_school_ok(school));
create policy bbprep_students_update on public.bbprep_students for update to authenticated
  using (public.bbprep_school_ok(school)) with check (public.bbprep_school_ok(school));
create policy bbprep_students_delete on public.bbprep_students for delete to authenticated using (public.bbprep_is_owner());

drop policy if exists bbprep_notes_select on public.bbprep_notes;
drop policy if exists bbprep_notes_insert on public.bbprep_notes;
create policy bbprep_notes_select on public.bbprep_notes for select to authenticated using (public.bbprep_school_ok(school));
create policy bbprep_notes_insert on public.bbprep_notes for insert to authenticated
  with check (public.bbprep_school_ok(school) and kind = 'note');
-- Notes are history: no update/delete policies (append-only from the app).

revoke all on table public.bbprep_tabs, public.bbprep_students, public.bbprep_notes,
  public.bbprep_ingest_secrets, public.bbprep_spark_locations, public.bbprep_ingest_pending from public, anon, authenticated;
grant select, update (form1, form2, form3, updated_at) on table public.bbprep_tabs to authenticated;
grant select, insert, update, delete on table public.bbprep_students to authenticated;
grant select, insert on table public.bbprep_notes to authenticated;

revoke all on function public.bbprep_is_owner(), public.bbprep_my_schools(), public.bbprep_school_ok(text),
  public.bbprep_has_access(), public.bbprep_actor_name(), public.bbprep_stage_label(text, smallint) from public, anon;
grant execute on function public.bbprep_is_owner(), public.bbprep_my_schools(), public.bbprep_school_ok(text),
  public.bbprep_has_access(), public.bbprep_actor_name(), public.bbprep_stage_label(text, smallint) to authenticated;

-- ---------- v1.1 (additive): belt size + prep-class partner ----------
alter table public.bbprep_students add column if not exists belt_size smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bbprep_students_belt_size_check') then
    alter table public.bbprep_students add constraint bbprep_students_belt_size_check check (belt_size between 0 and 8);
  end if;
end $$;
alter table public.bbprep_students add column if not exists partner_student_id uuid references public.bbprep_students(id) on delete set null;
alter table public.bbprep_students add column if not exists partner_name text not null default '';
