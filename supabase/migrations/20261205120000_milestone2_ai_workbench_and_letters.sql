-- Milestone 2: AI mistake resolutions persistence and AI growth letters archive.

create table public.ai_mistake_resolutions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  attachment_id uuid not null references public.attachments (id) on delete cascade,
  mistake_fingerprint text not null,
  resolved_by uuid not null references public.profiles (id) on delete restrict,
  resolved_at timestamptz not null default now(),
  constraint ai_mistake_resolutions_unique unique (attachment_id, mistake_fingerprint),
  constraint ai_mistake_resolutions_fp_check check (char_length(mistake_fingerprint) between 8 and 128)
);

create index ai_mistake_resolutions_exam_idx
  on public.ai_mistake_resolutions (exam_id);

create or replace function public.prepare_ai_mistake_resolution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attachment record;
begin
  select a.id, a.exam_id, a.deleted_at
    into v_attachment
    from public.attachments a
    where a.id = new.attachment_id;

  if not found or v_attachment.deleted_at is not null or v_attachment.exam_id <> new.exam_id then
    raise exception 'invalid_attachment_reference';
  end if;

  new.mistake_fingerprint := btrim(new.mistake_fingerprint);
  new.resolved_by := coalesce(auth.uid(), new.resolved_by);
  new.resolved_at := now();
  return new;
end;
$$;

create trigger ai_mistake_resolutions_prepare_row
before insert or update on public.ai_mistake_resolutions
for each row execute function public.prepare_ai_mistake_resolution();

alter table public.ai_mistake_resolutions enable row level security;

create policy visible_mistake_resolutions_are_readable
on public.ai_mistake_resolutions
for select
to authenticated
using (public.can_view_exam(exam_id, auth.uid()));

create policy editable_mistake_resolutions_can_be_inserted
on public.ai_mistake_resolutions
for insert
to authenticated
with check (
  resolved_by = auth.uid()
  and public.can_edit_exam(exam_id, auth.uid())
);

create policy editable_mistake_resolutions_can_be_deleted
on public.ai_mistake_resolutions
for delete
to authenticated
using (public.can_edit_exam(exam_id, auth.uid()));

revoke all on table public.ai_mistake_resolutions from anon, authenticated;
grant select, insert, delete on table public.ai_mistake_resolutions to authenticated;
grant select, insert, update, delete on table public.ai_mistake_resolutions to service_role;

create table public.ai_growth_letters (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  student_id uuid not null,
  generated_by uuid not null references public.profiles (id) on delete restrict,
  visibility public.visibility not null default 'shared',
  period_key text not null,
  period_label text not null,
  source_fingerprint text not null,
  source_exam_ids uuid[] not null default '{}'::uuid[],
  exam_count integer not null check (exam_count >= 1),
  model text not null,
  prompt_version text not null,
  title text not null,
  content jsonb not null,
  usage jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_growth_letters_student_member_fkey
    foreign key (space_id, student_id) references public.space_members (space_id, user_id) on delete restrict,
  constraint ai_growth_letters_generator_member_fkey
    foreign key (space_id, generated_by) references public.space_members (space_id, user_id) on delete restrict,
  constraint ai_growth_letters_fp_check check (source_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint ai_growth_letters_period_key_check check (char_length(period_key) between 1 and 40),
  constraint ai_growth_letters_period_label_check check (char_length(period_label) between 1 and 60),
  constraint ai_growth_letters_title_check check (char_length(title) between 1 and 160),
  constraint ai_growth_letters_content_check check (jsonb_typeof(content) = 'object'),
  constraint ai_growth_letters_cache_key unique (
    space_id,
    student_id,
    visibility,
    period_key,
    source_fingerprint,
    model,
    prompt_version
  )
);

create index ai_growth_letters_list_idx
  on public.ai_growth_letters (space_id, student_id, created_at desc);

alter table public.ai_growth_letters enable row level security;

create policy visible_ai_growth_letters_are_readable
on public.ai_growth_letters
for select
to authenticated
using (
  public.is_space_member(space_id, auth.uid())
  and (visibility = 'shared' or student_id = auth.uid())
  and not exists (
    select 1
    from unnest(source_exam_ids) as eid
    join public.exams e on e.id = eid
    where not public.can_view_exam(e.id, auth.uid())
  )
);

revoke all on table public.ai_growth_letters from anon, authenticated;
grant select on table public.ai_growth_letters to authenticated;
grant select, insert, update, delete on table public.ai_growth_letters to service_role;
