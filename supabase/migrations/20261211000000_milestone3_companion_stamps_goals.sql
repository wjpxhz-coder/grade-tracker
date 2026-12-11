-- Milestone 3: Paper stamps, 1-level note replies, audit activity extension,
-- per-member goals, and shared exam countdowns.

-- 1. Paper encouragement stamps & short sticky notes
create table public.exam_stamps (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete restrict,
  stamp_type text not null,
  message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint exam_stamps_exam_author_unique unique (exam_id, author_id),
  constraint exam_stamps_type_check check (
    stamp_type in ('flower', 'star', 'rocket', 'hug', 'medal', 'sparkle')
  ),
  constraint exam_stamps_message_check check (
    message is null or char_length(btrim(message)) between 1 and 200
  )
);

create index exam_stamps_exam_created_idx
  on public.exam_stamps (exam_id, created_at desc);

create or replace function public.prepare_exam_stamp_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    v_actor := coalesce(v_actor, new.author_id);
    if v_actor is null then
      raise exception using errcode = '42501', message = 'authentication_required';
    end if;
    new.author_id := v_actor;
    new.created_at := now();
    new.updated_at := now();
  else
    new.id := old.id;
    new.exam_id := old.exam_id;
    new.author_id := old.author_id;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;

  new.message := nullif(btrim(coalesce(new.message, '')), '');
  return new;
end;
$$;

create trigger exam_stamps_prepare_row
before insert or update on public.exam_stamps
for each row execute function public.prepare_exam_stamp_row();

alter table public.exam_stamps enable row level security;

create policy visible_exam_stamps_are_readable
on public.exam_stamps
for select
to authenticated
using (public.can_view_exam(exam_id, auth.uid()));

create policy authors_can_insert_exam_stamps
on public.exam_stamps
for insert
to authenticated
with check (
  author_id = auth.uid()
  and public.can_edit_exam(exam_id, auth.uid())
);

create policy authors_can_update_exam_stamps
on public.exam_stamps
for update
to authenticated
using (
  author_id = auth.uid()
  and public.can_edit_exam(exam_id, auth.uid())
)
with check (
  author_id = auth.uid()
  and public.can_edit_exam(exam_id, auth.uid())
);

create policy authors_can_delete_exam_stamps
on public.exam_stamps
for delete
to authenticated
using (
  author_id = auth.uid()
  and public.can_edit_exam(exam_id, auth.uid())
);

revoke all on table public.exam_stamps from anon, authenticated;
grant select, insert, update, delete on table public.exam_stamps to authenticated;
grant select, insert, update, delete on table public.exam_stamps to service_role;

-- 2. Single-level replies on exam_notes
alter table public.exam_notes
  add column if not exists parent_note_id uuid references public.exam_notes (id) on delete set null;

create index if not exists exam_notes_parent_idx
  on public.exam_notes (parent_note_id)
  where parent_note_id is not null and deleted_at is null;

create or replace function public.prepare_note_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_parent record;
begin
  if tg_op = 'INSERT' then
    v_actor := coalesce(v_actor, new.author_id);
    if v_actor is null then
      raise exception using errcode = '42501', message = 'authentication_required';
    end if;
    new.author_id := v_actor;
    new.created_at := now();
    new.updated_at := now();
    new.deleted_at := null;
    new.deleted_by := null;

    if new.parent_note_id is not null then
      if new.parent_note_id = new.id then
        raise exception 'invalid_parent_note';
      end if;
      select n.id, n.exam_id, n.parent_note_id, n.deleted_at
        into v_parent
        from public.exam_notes n
        where n.id = new.parent_note_id;

      if not found
         or v_parent.exam_id <> new.exam_id
         or v_parent.deleted_at is not null
         or v_parent.parent_note_id is not null then
        raise exception 'invalid_parent_note';
      end if;
    end if;
  else
    new.id := old.id;
    new.exam_id := old.exam_id;
    new.author_id := old.author_id;
    new.created_at := old.created_at;
    new.updated_at := now();

    if new.parent_note_id is distinct from old.parent_note_id then
      raise exception 'note_parent_immutable';
    end if;

    if old.deleted_at is null and new.deleted_at is not null then
      new.deleted_at := now();
      new.deleted_by := coalesce(v_actor, old.author_id);
    elsif old.deleted_at is not null and new.deleted_at is null then
      new.deleted_by := null;
    else
      new.deleted_by := old.deleted_by;
    end if;
  end if;

  return new;
end;
$$;

-- 3. Extend audit_events to capture exam_stamp events while preserving note content privacy
alter table public.audit_events
  drop constraint if exists audit_events_entity_type_check;

alter table public.audit_events
  add constraint audit_events_entity_type_check check (
    entity_type in ('exam', 'subject_score', 'exam_note', 'attachment', 'exam_stamp')
  );

create or replace function public.record_audit_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_source jsonb;
  v_exam_id uuid;
  v_space_id uuid;
  v_student_id uuid;
  v_visibility public.visibility;
  v_actor_id uuid;
  v_action public.audit_action;
  v_entity_type text;
begin
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  v_new := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  v_source := coalesce(v_new, v_old);

  if tg_op = 'UPDATE'
     and (v_new - 'purge_started_at') = (v_old - 'purge_started_at') then
    return new;
  end if;

  v_entity_type := case tg_table_name
    when 'exams' then 'exam'
    when 'subject_scores' then 'subject_score'
    when 'exam_notes' then 'exam_note'
    when 'attachments' then 'attachment'
    when 'exam_stamps' then 'exam_stamp'
  end;

  -- Audit that a note changed without duplicating its private text into a
  -- second long-lived payload. The note row itself remains recoverable for 30 days.
  if tg_table_name = 'exam_notes' then
    v_old := case when v_old is null then null else v_old - 'content' end;
    v_new := case when v_new is null then null else v_new - 'content' end;
  end if;

  if tg_table_name = 'exams' then
    v_exam_id := (v_source ->> 'id')::uuid;
    v_space_id := (v_source ->> 'space_id')::uuid;
    v_student_id := (v_source ->> 'student_id')::uuid;
    v_visibility := (v_source ->> 'visibility')::public.visibility;
  else
    v_exam_id := (v_source ->> 'exam_id')::uuid;
    select e.space_id, e.student_id, e.visibility
    into v_space_id, v_student_id, v_visibility
    from public.exams e
    where e.id = v_exam_id;

    -- A cascading hard delete is represented by the parent exam event.
    if not found then
      if tg_op = 'DELETE' then
        return old;
      end if;
      raise exception using errcode = '23503', message = 'audit_exam_not_found';
    end if;
  end if;

  v_actor_id := coalesce(
    auth.uid(),
    nullif(v_source ->> 'updated_by', '')::uuid,
    nullif(v_source ->> 'deleted_by', '')::uuid,
    nullif(v_source ->> 'author_id', '')::uuid,
    nullif(v_source ->> 'uploader_id', '')::uuid,
    nullif(v_source ->> 'created_by', '')::uuid
  );

  if tg_op = 'INSERT' then
    v_action := 'create';
  elsif tg_op = 'DELETE' then
    v_action := 'delete';
  elsif (v_old ->> 'deleted_at') is null and (v_new ->> 'deleted_at') is not null then
    v_action := 'delete';
  elsif (v_old ->> 'deleted_at') is not null and (v_new ->> 'deleted_at') is null then
    v_action := 'restore';
  else
    v_action := 'update';
  end if;

  insert into public.audit_events (
    space_id,
    exam_id,
    student_id,
    visibility,
    actor_id,
    action,
    entity_type,
    entity_id,
    old_data,
    new_data,
    changes
  ) values (
    v_space_id,
    v_exam_id,
    v_student_id,
    v_visibility,
    v_actor_id,
    v_action,
    v_entity_type,
    (v_source ->> 'id')::uuid,
    v_old,
    v_new,
    jsonb_build_object('old', v_old, 'new', v_new)
  );

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger exam_stamps_record_audit
after insert or update or delete on public.exam_stamps
for each row execute function public.record_audit_event();

-- 4. Per-member metric goals
create table public.space_goals (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  student_id uuid not null,
  metric text not null,
  target_score numeric(8, 2),
  target_score_rate numeric(5, 2),
  target_rank integer,
  note text,
  updated_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint space_goals_member_fkey
    foreign key (space_id, student_id) references public.space_members (space_id, user_id) on delete cascade,
  constraint space_goals_unique unique (space_id, student_id, metric),
  constraint space_goals_metric_check check (
    metric in ('total', 'chinese', 'math', 'english', 'biology', 'chemistry', 'physics')
  ),
  constraint space_goals_target_score_check check (
    target_score is null or (target_score > 0 and target_score <= 2000)
  ),
  constraint space_goals_target_rate_check check (
    target_score_rate is null or (target_score_rate > 0 and target_score_rate <= 100)
  ),
  constraint space_goals_target_rank_check check (
    target_rank is null or target_rank >= 1
  ),
  constraint space_goals_at_least_one_target check (
    target_score is not null or target_score_rate is not null or target_rank is not null
  ),
  constraint space_goals_note_check check (
    note is null or char_length(btrim(note)) between 1 and 120
  )
);

create index space_goals_space_student_idx
  on public.space_goals (space_id, student_id);

create or replace function public.prepare_space_goal_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := coalesce(auth.uid(), new.updated_by);
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.id := old.id;
    new.space_id := old.space_id;
    new.student_id := old.student_id;
    new.metric := old.metric;
    new.created_at := old.created_at;
  end if;

  new.updated_by := v_actor;
  new.updated_at := now();
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  return new;
end;
$$;

create trigger space_goals_prepare_row
before insert or update on public.space_goals
for each row execute function public.prepare_space_goal_row();

alter table public.space_goals enable row level security;

create policy members_can_view_space_goals
on public.space_goals
for select
to authenticated
using (public.is_space_member(space_id, auth.uid()));

create policy members_can_insert_space_goals
on public.space_goals
for insert
to authenticated
with check (
  updated_by = auth.uid()
  and public.is_space_member(space_id, auth.uid())
);

create policy members_can_update_space_goals
on public.space_goals
for update
to authenticated
using (public.is_space_member(space_id, auth.uid()))
with check (
  updated_by = auth.uid()
  and public.is_space_member(space_id, auth.uid())
);

create policy members_can_delete_space_goals
on public.space_goals
for delete
to authenticated
using (public.is_space_member(space_id, auth.uid()));

revoke all on table public.space_goals from anon, authenticated;
grant select, insert, update, delete on table public.space_goals to authenticated;
grant select, insert, update, delete on table public.space_goals to service_role;

-- 5. Shared milestone exam countdowns
create table public.exam_countdowns (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  title text not null,
  target_date date not null,
  note text,
  is_pinned boolean not null default false,
  created_by uuid not null references public.profiles (id) on delete restrict,
  updated_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint exam_countdowns_title_check check (
    char_length(btrim(title)) between 1 and 60
  ),
  constraint exam_countdowns_note_check check (
    note is null or char_length(btrim(note)) between 1 and 160
  )
);

create index exam_countdowns_space_idx
  on public.exam_countdowns (space_id, is_pinned desc, target_date asc);

create or replace function public.prepare_exam_countdown_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := coalesce(auth.uid(), new.updated_by, new.created_by);
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if tg_op = 'INSERT' then
    new.created_by := v_actor;
    new.created_at := now();
  else
    new.id := old.id;
    new.space_id := old.space_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;

  new.updated_by := v_actor;
  new.updated_at := now();
  new.title := btrim(new.title);
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  return new;
end;
$$;

create trigger exam_countdowns_prepare_row
before insert or update on public.exam_countdowns
for each row execute function public.prepare_exam_countdown_row();

alter table public.exam_countdowns enable row level security;

create policy members_can_view_exam_countdowns
on public.exam_countdowns
for select
to authenticated
using (public.is_space_member(space_id, auth.uid()));

create policy members_can_insert_exam_countdowns
on public.exam_countdowns
for insert
to authenticated
with check (
  created_by = auth.uid()
  and updated_by = auth.uid()
  and public.is_space_member(space_id, auth.uid())
);

create policy members_can_update_exam_countdowns
on public.exam_countdowns
for update
to authenticated
using (public.is_space_member(space_id, auth.uid()))
with check (
  updated_by = auth.uid()
  and public.is_space_member(space_id, auth.uid())
);

create policy members_can_delete_exam_countdowns
on public.exam_countdowns
for delete
to authenticated
using (public.is_space_member(space_id, auth.uid()));

revoke all on table public.exam_countdowns from anon, authenticated;
grant select, insert, update, delete on table public.exam_countdowns to authenticated;
grant select, insert, update, delete on table public.exam_countdowns to service_role;
