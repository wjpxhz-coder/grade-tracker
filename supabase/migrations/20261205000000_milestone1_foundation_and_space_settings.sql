-- Milestone 1: fix AI rate-limit RPC, harden RLS helper functions,
-- support space-configurable exam defaults, immediate Trash permanent delete,
-- and orphan profile avatar cleanup.

-- 1. Fix P0 AI daily rate-limit RPC so requests >= p_max_limit are rejected.
create or replace function public.check_and_increment_ai_usage(
  p_user_id uuid,
  p_usage_date date,
  p_max_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_max_limit is null or p_max_limit <= 0 then
    return false;
  end if;

  insert into public.ai_analysis_rate_limits (user_id, usage_date, analysis_count, created_at, updated_at)
  values (p_user_id, p_usage_date, 1, now(), now())
  on conflict (user_id, usage_date) do update
  set analysis_count = public.ai_analysis_rate_limits.analysis_count + 1,
      updated_at = now()
  where public.ai_analysis_rate_limits.analysis_count < p_max_limit
  returning analysis_count into v_count;

  return v_count is not null;
end;
$$;

revoke all on function public.check_and_increment_ai_usage(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.check_and_increment_ai_usage(uuid, date, integer) to service_role;

-- 2. Space-configurable exam defaults (participant count & 6 subject full scores).
alter table public.spaces
  add column if not exists default_participant_count integer default 1400;

alter table public.spaces
  add column if not exists default_subject_full_scores jsonb not null
  default '{"chinese":150,"math":150,"english":150,"biology":100,"chemistry":100,"physics":100}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'spaces_default_participant_count_check'
  ) then
    alter table public.spaces
      add constraint spaces_default_participant_count_check
      check (default_participant_count is null or (default_participant_count between 1 and 1000000));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'spaces_default_subject_full_scores_check'
  ) then
    alter table public.spaces
      add constraint spaces_default_subject_full_scores_check
      check (jsonb_typeof(default_subject_full_scores) = 'object');
  end if;
end $$;

-- 3. Harden SECURITY DEFINER helper functions against cross-user probing.
create or replace function public.is_space_member(
  p_space_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and (
      coalesce(auth.role(), '') <> 'authenticated'
      or exists (
        select 1
        from public.space_members me
        where me.space_id = p_space_id
          and me.user_id = auth.uid()
      )
    )
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id = p_space_id
        and sm.user_id = p_user_id
    );
$$;

create or replace function public.can_view_exam(
  p_exam_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and (coalesce(auth.role(), '') <> 'authenticated' or p_user_id = auth.uid())
    and exists (
      select 1
      from public.exams e
      join public.space_members sm
        on sm.space_id = e.space_id
       and sm.user_id = p_user_id
      where e.id = p_exam_id
        and (e.visibility = 'shared' or e.student_id = p_user_id)
    );
$$;

create or replace function public.can_edit_exam(
  p_exam_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and (coalesce(auth.role(), '') <> 'authenticated' or p_user_id = auth.uid())
    and exists (
      select 1
      from public.exams e
      join public.space_members sm
        on sm.space_id = e.space_id
       and sm.user_id = p_user_id
      where e.id = p_exam_id
        and e.deleted_at is null
        and e.purge_started_at is null
        and (e.visibility = 'shared' or e.student_id = p_user_id)
    );
$$;

create or replace function public.storage_path_allowed(
  p_name text,
  p_write boolean,
  p_user_id uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_space_id uuid;
  v_exam_id uuid;
begin
  if p_user_id is null or p_name is null then
    return false;
  end if;
  if coalesce(auth.role(), '') = 'authenticated' and p_user_id is distinct from auth.uid() then
    return false;
  end if;

  begin
    v_space_id := split_part(p_name, '/', 1)::uuid;
    v_exam_id := split_part(p_name, '/', 2)::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  if split_part(p_name, '/', 3) = '' or split_part(p_name, '/', 4) <> '' then
    return false;
  end if;

  if p_write then
    return exists (
      select 1
      from public.exams e
      where e.id = v_exam_id
        and e.space_id = v_space_id
        and public.can_edit_exam(e.id, p_user_id)
    );
  end if;

  return exists (
    select 1
    from public.exams e
    where e.id = v_exam_id
      and e.space_id = v_space_id
      and public.can_view_exam(e.id, p_user_id)
  );
end;
$$;

create or replace function public.profile_avatar_path_is_owned(
  p_name text,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and (coalesce(auth.role(), '') <> 'authenticated' or p_user_id = auth.uid())
    and exists (
      select 1
      from public.space_members sm
      where sm.user_id = p_user_id
    )
    and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]+\.webp$'
    and split_part(p_name, '/', 1) = p_user_id::text;
$$;

create or replace function public.can_read_profile_avatar(
  p_name text,
  p_user_id uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  if p_user_id is null
     or (coalesce(auth.role(), '') = 'authenticated' and p_user_id is distinct from auth.uid())
     or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]+\.webp$' then
    return false;
  end if;

  v_owner_id := split_part(p_name, '/', 1)::uuid;
  return exists (
    select 1
    from public.space_members owner_membership
    join public.space_members viewer_membership
      on viewer_membership.space_id = owner_membership.space_id
    where owner_membership.user_id = v_owner_id
      and viewer_membership.user_id = p_user_id
  );
end;
$$;

-- 4. Space exam defaults updater RPC.
create or replace function public.update_space_exam_defaults(
  p_space_id uuid,
  p_default_participant_count integer,
  p_default_subject_full_scores jsonb
)
returns public.spaces
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_subjects text[] := array['chinese', 'math', 'english', 'biology', 'chemistry', 'physics'];
  v_subject text;
  v_raw jsonb;
  v_score numeric;
  v_clean jsonb := '{}'::jsonb;
  v_space public.spaces%rowtype;
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if not exists (
    select 1
    from public.space_members sm
    where sm.space_id = p_space_id
      and sm.user_id = v_actor
  ) then
    raise exception using errcode = '42501', message = 'not_space_member';
  end if;

  if p_default_participant_count is not null
     and (p_default_participant_count < 1 or p_default_participant_count > 1000000) then
    raise exception using errcode = '23514', message = 'invalid_default_participant_count';
  end if;

  if p_default_subject_full_scores is null or jsonb_typeof(p_default_subject_full_scores) <> 'object' then
    raise exception using errcode = '23514', message = 'invalid_default_subject_full_scores';
  end if;

  foreach v_subject in array v_subjects loop
    v_raw := p_default_subject_full_scores -> v_subject;
    if v_raw is null or jsonb_typeof(v_raw) <> 'number' then
      raise exception using errcode = '23514', message = 'missing_subject_full_score';
    end if;
    v_score := (p_default_subject_full_scores ->> v_subject)::numeric;
    if v_score <= 0 or v_score > 1000 then
      raise exception using errcode = '23514', message = 'invalid_subject_full_score';
    end if;
    v_clean := jsonb_set(v_clean, array[v_subject], to_jsonb(round(v_score, 2)));
  end loop;

  update public.spaces
  set default_participant_count = p_default_participant_count,
      default_subject_full_scores = v_clean,
      updated_at = now()
  where id = p_space_id
  returning * into v_space;

  return v_space;
end;
$$;

revoke execute on function public.update_space_exam_defaults(uuid, integer, jsonb) from public, anon;
grant execute on function public.update_space_exam_defaults(uuid, integer, jsonb) to authenticated;

-- 5. Immediate Trash permanent delete RPCs and storage cleanup policy.
create or replace function public.permanently_delete_exam(p_exam_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_paths text[];
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  select e.*
  into v_exam
  from public.exams e
  join public.space_members sm
    on sm.space_id = e.space_id
   and sm.user_id = v_actor
  where e.id = p_exam_id
    and e.deleted_at is not null
    and e.purge_started_at is null
    and (e.visibility = 'shared' or e.student_id = v_actor)
  for update of e;

  if not found then
    raise exception using errcode = 'P0002', message = 'deleted_exam_not_found';
  end if;

  select coalesce(
    array_agg(distinct p.path) filter (where p.path is not null),
    array[]::text[]
  )
  into v_paths
  from (
    select a.storage_path as path from public.attachments a where a.exam_id = p_exam_id
    union all
    select a.thumbnail_path as path from public.attachments a where a.exam_id = p_exam_id
  ) p;

  delete from public.exams where id = p_exam_id;
  delete from public.audit_events where exam_id = p_exam_id;

  return v_paths;
end;
$$;

create or replace function public.permanently_delete_attachment(p_attachment_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_attachment public.attachments%rowtype;
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  select a.*
  into v_attachment
  from public.attachments a
  join public.exams e on e.id = a.exam_id
  join public.space_members sm
    on sm.space_id = e.space_id
   and sm.user_id = v_actor
  where a.id = p_attachment_id
    and a.deleted_at is not null
    and a.purge_started_at is null
    and e.purge_started_at is null
    and (e.visibility = 'shared' or e.student_id = v_actor)
  for update of a;

  if not found then
    raise exception using errcode = 'P0002', message = 'deleted_attachment_not_found';
  end if;

  delete from public.attachments where id = p_attachment_id;
  delete from public.audit_events
  where entity_type = 'attachment' and entity_id = p_attachment_id;

  return array[v_attachment.storage_path, v_attachment.thumbnail_path]::text[];
end;
$$;

create or replace function public.permanently_delete_note(p_note_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  delete from public.exam_notes n
  using public.exams e
  join public.space_members sm
    on sm.space_id = e.space_id
   and sm.user_id = v_actor
  where n.id = p_note_id
    and n.exam_id = e.id
    and n.deleted_at is not null
    and n.author_id = v_actor
    and (e.visibility = 'shared' or e.student_id = v_actor);

  if not found then
    raise exception using errcode = 'P0002', message = 'deleted_note_not_found';
  end if;

  delete from public.audit_events
  where entity_type = 'exam_note' and entity_id = p_note_id;
end;
$$;

revoke execute on function public.permanently_delete_exam(uuid) from public, anon;
revoke execute on function public.permanently_delete_attachment(uuid) from public, anon;
revoke execute on function public.permanently_delete_note(uuid) from public, anon;
grant execute on function public.permanently_delete_exam(uuid) to authenticated;
grant execute on function public.permanently_delete_attachment(uuid) to authenticated;
grant execute on function public.permanently_delete_note(uuid) to authenticated;

drop policy if exists members_can_remove_unreferenced_exam_objects on storage.objects;
create policy members_can_remove_unreferenced_exam_objects
on storage.objects for delete
to authenticated
using (
  bucket_id = 'exam-attachments'
  and split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and public.is_space_member(split_part(name, '/', 1)::uuid, auth.uid())
  and not exists (
    select 1
    from public.attachments a
    where a.storage_path = name or a.thumbnail_path = name
  )
);

-- 6. Orphan profile avatar cleanup + pg_cron URL normalization and timeout.
create or replace function public.list_stale_orphan_avatars(
  p_before timestamptz,
  p_limit integer default 100
)
returns table (storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'profile-avatars'
    and o.created_at < p_before
    and not exists (
      select 1
      from public.profiles p
      where p.avatar_path = o.name
    )
  order by o.created_at, o.name
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke execute on function public.list_stale_orphan_avatars(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.list_stale_orphan_avatars(timestamptz, integer) to service_role;

select cron.unschedule(jobid)
from cron.job
where jobname = 'purge-deleted-daily';

select cron.schedule(
  'purge-deleted-daily',
  '15 3 * * *',
  $job$
    select net.http_post(
      url := rtrim((
        select decrypted_secret from vault.decrypted_secrets
        where name = 'project_url' limit 1
      ), '/') || '/functions/v1/purge-deleted',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret from vault.decrypted_secrets
          where name = 'purge_cron_secret' limit 1
        )
      ),
      body := jsonb_build_object('source', 'pg_cron'),
      timeout_milliseconds := 30000
    )
    where exists (
      select 1 from vault.decrypted_secrets where name = 'project_url'
    ) and exists (
      select 1 from vault.decrypted_secrets where name = 'purge_cron_secret'
    );
  $job$
);
