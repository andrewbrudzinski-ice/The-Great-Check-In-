-- ============================================================================
-- Per-person punishment check-offs. Already part of schema.sql; run this file
-- once if you set up the database before it existed. Idempotent.
--
-- A week's group punishment is owed by everyone who played that week (not
-- paused players, not people who joined mid-week: the same rows as
-- weekly_results with exempt = false). Each of them ticks off their own part;
-- the week turns 'done' once they all have. The club owner can tick anyone's
-- (for someone who forgets). Weeks already marked done count as done by all.
-- ============================================================================

create table if not exists public.punishment_checkoffs (
  punishment_id uuid not null references public.punishments (id) on delete cascade,
  user_id       uuid not null references public.users (id) on delete cascade,
  done_at       timestamptz not null default now(),
  primary key (punishment_id, user_id)
);
alter table public.punishment_checkoffs enable row level security;

drop policy if exists "players read punishment checkoffs" on public.punishment_checkoffs;
create policy "players read punishment checkoffs" on public.punishment_checkoffs
  for select to authenticated using (public.is_player());
-- No write policies: check-offs go through set_punishment_checkoff().

-- Keep punishments.status in step: 'done' once everyone who owes it has ticked.
create or replace function app_private.sync_punishment(p_punishment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  owers int;
  ticked int;
  last_at timestamptz;
  last_by uuid;
begin
  select count(*) into owers
    from public.punishments p join public.weekly_results r on r.week_id = p.week_id
   where p.id = p_punishment and not r.exempt;
  select count(*) into ticked
    from public.punishments p
    join public.weekly_results r on r.week_id = p.week_id and not r.exempt
    join public.punishment_checkoffs c on c.punishment_id = p.id and c.user_id = r.user_id
   where p.id = p_punishment;
  select c.done_at, c.user_id into last_at, last_by
    from public.punishment_checkoffs c where c.punishment_id = p_punishment
   order by c.done_at desc limit 1;

  update public.punishments
     set status       = case when owers > 0 and ticked >= owers then 'done' else 'owed' end,
         completed_at = case when owers > 0 and ticked >= owers then last_at end,
         completed_by = case when owers > 0 and ticked >= owers then last_by end
   where id = p_punishment;
end $$;
revoke all on function app_private.sync_punishment(uuid) from public, anon, authenticated;

-- Tick (or untick) one player's part of a week's punishment.
create or replace function public.set_punishment_checkoff(p_week_start date, p_user uuid, p_done boolean)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pid uuid;
begin
  if uid is null or not exists (select 1 from public.users where id = uid) then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if p_user is distinct from uid and not public.is_owner() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  perform public.finalize_past_weeks();

  select p.id into pid
    from public.punishments p join public.weeks w on w.id = p.week_id
   where w.start_date = p_week_start;
  if pid is null then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  if not exists (
    select 1 from public.punishments p join public.weekly_results r on r.week_id = p.week_id
     where p.id = pid and r.user_id = p_user and not r.exempt
  ) then
    return json_build_object('ok', false, 'code', 'not_owed');
  end if;

  if p_done then
    insert into public.punishment_checkoffs (punishment_id, user_id) values (pid, p_user)
    on conflict (punishment_id, user_id) do nothing;
  else
    delete from public.punishment_checkoffs where punishment_id = pid and user_id = p_user;
  end if;
  perform app_private.sync_punishment(pid);
  return json_build_object('ok', true);
end $$;
revoke all on function public.set_punishment_checkoff(date, uuid, boolean) from public, anon;
grant execute on function public.set_punishment_checkoff(date, uuid, boolean) to authenticated;

-- Older versions of the app mark a whole week done: now that ticks off just
-- the caller's own part, so nobody can skip it for the group.
create or replace function public.set_punishment_done(p_week_start date, p_done boolean)
returns json language sql security definer set search_path = public as $$
  select public.set_punishment_checkoff(p_week_start, auth.uid(), p_done);
$$;
revoke all on function public.set_punishment_done(date, boolean) from public, anon;
grant execute on function public.set_punishment_done(date, boolean) to authenticated;

-- Weeks already marked done: everyone who owed them counts as done.
insert into public.punishment_checkoffs (punishment_id, user_id, done_at)
select p.id, r.user_id, coalesce(p.completed_at, now())
  from public.punishments p
  join public.weekly_results r on r.week_id = p.week_id and not r.exempt
 where p.status = 'done'
on conflict (punishment_id, user_id) do nothing;

-- Live updates when someone ticks theirs.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.punishment_checkoffs;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
