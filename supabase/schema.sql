-- ============================================================================
-- THE GREAT CHECK IN — Supabase schema
--
-- Run this whole file once in the Supabase SQL editor (it is idempotent, so
-- re-running it to pick up changes is safe).
--
-- Security model
--   * Every player is a Supabase Auth user with a row in public.users.
--   * Clients can READ everything (it's a private club) but can never INSERT a
--     check-in directly. The only way in is public.check_in(), which runs in
--     Postgres with the caller's auth.uid(), measures the distance to the gym
--     itself, enforces the cooldown and stamps the server time.
--   * Week results are written by public.finalize_past_weeks(), also server
--     side. Clients call it lazily on load; it is idempotent.
-- ============================================================================

create extension if not exists pgcrypto;

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Private config (not exposed through the API)
-- ----------------------------------------------------------------------------
create table if not exists app_private.config (
  id          int primary key default 1 check (id = 1),
  -- If set, sign-ups must provide this code. Leave null if you create the
  -- three accounts yourself from the Supabase dashboard.
  invite_code text
);
insert into app_private.config (id, invite_code) values (1, null)
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- Players
-- ----------------------------------------------------------------------------
create table if not exists public.users (
  id         uuid primary key references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  avatar     text not null default '💪' check (char_length(avatar) <= 500),
  color      text not null default '#c8ff3d' check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_admin   boolean not null default false,
  created_at timestamptz not null default now()
);

-- Per-player weekly goal (e.g. 3 instead of the club's 5). Null = club default.
alter table public.users add column if not exists weekly_requirement int
  check (weekly_requirement between 1 and 14);

-- Paused players (injury, travel…) stay in the club but don't count: their
-- weeks are recorded as exempt and never trigger the group punishment.
alter table public.users add column if not exists paused boolean not null default false;

-- The club owner: one person with full control. Admins are helpers with a
-- smaller set of powers (approving gyms, pausing others, tidying the chat).
alter table public.users add column if not exists is_owner boolean not null default false;
create unique index if not exists users_one_owner on public.users ((true)) where is_owner;
-- Existing clubs: the longest-standing admin (else the first player) is the owner.
update public.users set is_owner = true, is_admin = true
 where id = (select id from public.users order by is_admin desc, created_at, id limit 1)
   and not exists (select 1 from public.users where is_owner);

-- ----------------------------------------------------------------------------
-- Settings (single row)
-- ----------------------------------------------------------------------------
create table if not exists public.settings (
  id                 int primary key default 1 check (id = 1),
  app_title          text not null default 'The Great Check In',
  app_subtitle       text not null default '5 check-ins. Every week. No excuses.',
  gym_name           text not null default 'The Gym',
  gym_latitude       double precision check (gym_latitude between -90 and 90),
  gym_longitude      double precision check (gym_longitude between -180 and 180),
  check_in_radius    int not null default 150 check (check_in_radius between 25 and 5000),
  weekly_requirement int not null default 5 check (weekly_requirement between 1 and 14),
  cooldown_hours     numeric not null default 4 check (cooldown_hours between 0 and 24),
  punishment         text not null default 'Saturday 6 AM group workout. Nobody skips.',
  timezone           text not null default 'America/New_York',
  updated_at         timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- Gyms. Players can use different gyms; a check-in counts at any approved one.
-- A gym added by a non-admin stays 'pending' until ANOTHER player approves it,
-- so nobody can quietly register their living room.
-- (settings.gym_* columns are the pre-multi-gym location, migrated below.)
-- ----------------------------------------------------------------------------
create table if not exists public.gyms (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  radius_m    int not null default 150 check (radius_m between 25 and 1000),
  status      text not null default 'pending' check (status in ('pending', 'approved')),
  created_by  uuid references public.users (id) on delete set null,
  approved_by uuid references public.users (id) on delete set null,
  archived    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- One-time migration of the old single gym setting.
insert into public.gyms (name, latitude, longitude, radius_m, status)
select gym_name, gym_latitude, gym_longitude, least(greatest(check_in_radius, 25), 1000), 'approved'
from public.settings
where id = 1 and gym_latitude is not null and gym_longitude is not null
  and not exists (select 1 from public.gyms);

-- ----------------------------------------------------------------------------
-- Check-ins (one row per verified visit — never continuous location)
-- ----------------------------------------------------------------------------
create table if not exists public.check_ins (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users (id) on delete cascade,
  latitude      double precision not null,
  longitude     double precision not null,
  accuracy      double precision,
  distance_m    double precision,
  gym_name      text not null,
  checked_in_at timestamptz not null default now()
);
-- radius in force when the check-in was verified (added later; nullable for old rows)
alter table public.check_ins add column if not exists radius_m int;
alter table public.check_ins add column if not exists gym_id uuid references public.gyms (id) on delete set null;
-- Admin-added check-ins (someone forgot): no GPS, clearly labelled.
alter table public.check_ins add column if not exists manual boolean not null default false;
alter table public.check_ins add column if not exists added_by uuid references public.users (id) on delete set null;
alter table public.check_ins add column if not exists note text check (char_length(note) <= 140);
-- A manual check-in can be at a gym that isn't one of the club's: gym_id is null,
-- gym_name is what the owner typed, and the location is optional. A check-in
-- made with the button always has one.
alter table public.check_ins alter column latitude drop not null;
alter table public.check_ins alter column longitude drop not null;
alter table public.check_ins drop constraint if exists check_ins_location;
alter table public.check_ins add constraint check_ins_location
  check ((latitude is null) = (longitude is null) and (latitude is not null or manual));
create index if not exists check_ins_user_time on public.check_ins (user_id, checked_in_at desc);
create index if not exists check_ins_time on public.check_ins (checked_in_at desc);

-- ----------------------------------------------------------------------------
-- Weeks + frozen results
-- ----------------------------------------------------------------------------
create table if not exists public.weeks (
  id           uuid primary key default gen_random_uuid(),
  start_date   date not null unique,          -- Monday (in settings.timezone)
  end_date     date not null,                 -- Sunday
  finalized_at timestamptz,
  created_at   timestamptz not null default now()
);

create table if not exists public.weekly_results (
  id             uuid primary key default gen_random_uuid(),
  week_id        uuid not null references public.weeks (id) on delete cascade,
  user_id        uuid not null references public.users (id) on delete cascade,
  check_in_count int not null,
  requirement    int not null,
  completed      boolean not null,
  punishment     text,                        -- null when completed
  created_at     timestamptz not null default now(),
  unique (week_id, user_id)
);
-- The player was paused when the week closed: shown, but never a culprit.
alter table public.weekly_results add column if not exists exempt boolean not null default false;

-- One group punishment per failed week: if anyone misses, everyone pays.
create table if not exists public.punishments (
  id           uuid primary key default gen_random_uuid(),
  week_id      uuid not null unique references public.weeks (id) on delete cascade,
  punishment   text not null,                 -- the agreed punishment at the time
  status       text not null default 'owed' check (status in ('owed', 'done')),
  completed_at timestamptz,
  completed_by uuid references public.users (id) on delete set null,
  created_at   timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Row level security
-- ----------------------------------------------------------------------------
alter table public.users          enable row level security;
alter table public.settings       enable row level security;
alter table public.check_ins      enable row level security;
alter table public.weeks          enable row level security;
alter table public.weekly_results enable row level security;
alter table public.punishments    enable row level security;
alter table public.gyms           enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.users where id = auth.uid()), false);
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_owner from public.users where id = auth.uid()), false);
$$;

create or replace function public.is_player() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid());
$$;

drop policy if exists "players read users" on public.users;
create policy "players read users" on public.users
  for select to authenticated using (public.is_player());

drop policy if exists "edit self or admin" on public.users;
drop policy if exists "edit self or owner" on public.users;
create policy "edit self or owner" on public.users
  for update to authenticated
  using (id = auth.uid() or public.is_owner())
  with check (id = auth.uid() or public.is_owner());

-- Only these columns are editable from the client (is_admin/is_owner are not).
revoke update on public.users from authenticated;
grant update (name, avatar, color) on public.users to authenticated;

drop policy if exists "players read settings" on public.settings;
create policy "players read settings" on public.settings
  for select to authenticated using (public.is_player());

drop policy if exists "admins edit settings" on public.settings;
drop policy if exists "owner edits settings" on public.settings;
create policy "owner edits settings" on public.settings
  for update to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "players read check-ins" on public.check_ins;
create policy "players read check-ins" on public.check_ins
  for select to authenticated using (public.is_player());
-- No insert/update/delete policies: check-ins only enter through check_in().

drop policy if exists "players read weeks" on public.weeks;
create policy "players read weeks" on public.weeks
  for select to authenticated using (public.is_player());

drop policy if exists "players read gyms" on public.gyms;
create policy "players read gyms" on public.gyms
  for select to authenticated using (public.is_player());
-- No write policies: gyms change only through the gym functions below.

drop policy if exists "players read punishments" on public.punishments;
create policy "players read punishments" on public.punishments
  for select to authenticated using (public.is_player());
-- No write policies: status changes go through set_punishment_done().

drop policy if exists "players read results" on public.weekly_results;
create policy "players read results" on public.weekly_results
  for select to authenticated using (public.is_player());

-- ----------------------------------------------------------------------------
-- New auth user -> player profile
-- ----------------------------------------------------------------------------
create or replace function app_private.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  required_code text;
  palette text[] := array['#c8ff3d', '#3dd9ff', '#ff5c8a', '#b18cff', '#ffb547', '#4ade80'];
  n int;
begin
  select invite_code into required_code from app_private.config where id = 1;
  if coalesce(required_code, '') <> ''
     and coalesce(new.raw_user_meta_data ->> 'invite_code', '') <> required_code then
    raise exception 'Invalid invite code';
  end if;

  select count(*) into n from public.users;
  insert into public.users (id, name, avatar, color, is_admin, is_owner)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)), 40),
    coalesce(nullif(new.raw_user_meta_data ->> 'avatar', ''), '💪'),
    palette[(n % array_length(palette, 1)) + 1],
    n = 0,                                  -- first player in is the owner (and an admin)
    n = 0
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app_private.handle_new_user();

-- ----------------------------------------------------------------------------
-- Distance helper (meters, haversine)
-- ----------------------------------------------------------------------------
create or replace function public.distance_m(lat1 double precision, lng1 double precision,
                                             lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$$;

-- ----------------------------------------------------------------------------
-- THE check-in. All validation happens here, not in the browser.
-- ----------------------------------------------------------------------------
create or replace function public.check_in(p_latitude double precision,
                                           p_longitude double precision,
                                           p_accuracy double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  s    public.settings;
  d    double precision;
  last timestamptz;
  rec  public.check_ins;
  gym  record;
  pending_name text;
begin
  if uid is null then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if not exists (select 1 from public.users where id = uid) then
    return json_build_object('ok', false, 'code', 'no_profile');
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    return json_build_object('ok', false, 'code', 'invalid_location');
  end if;

  select * into s from public.settings where id = 1;

  -- Wildly imprecise fixes (IP-based desktop location etc.) are rejected.
  if p_accuracy is not null and p_accuracy > 1000 then
    return json_build_object('ok', false, 'code', 'low_accuracy', 'accuracy', round(p_accuracy));
  end if;

  if not exists (select 1 from public.gyms where status = 'approved' and not archived) then
    return json_build_object('ok', false, 'code', 'no_gym');
  end if;

  -- Nearest approved gym you're inside of; failing that, the nearest one.
  select g.*, public.distance_m(p_latitude, p_longitude, g.latitude, g.longitude) as d
    into gym
    from public.gyms g
   where g.status = 'approved' and not g.archived
   order by (public.distance_m(p_latitude, p_longitude, g.latitude, g.longitude) <= g.radius_m) desc,
            public.distance_m(p_latitude, p_longitude, g.latitude, g.longitude)
   limit 1;
  d := gym.d;

  if d > gym.radius_m then
    -- Standing in a gym that's still awaiting approval? Say so.
    select g.name into pending_name
      from public.gyms g
     where g.status = 'pending' and not g.archived
       and public.distance_m(p_latitude, p_longitude, g.latitude, g.longitude) <= g.radius_m
     limit 1;
    if pending_name is not null then
      return json_build_object('ok', false, 'code', 'gym_pending', 'gym_name', pending_name);
    end if;
    return json_build_object('ok', false, 'code', 'too_far',
                             'distance', round(d), 'radius', gym.radius_m, 'gym_name', gym.name);
  end if;

  -- Serialize per player so two fast taps can't both slip past the cooldown.
  perform pg_advisory_xact_lock(hashtext('check_in:' || uid::text));

  select max(checked_in_at) into last from public.check_ins where user_id = uid;
  if last is not null and last > now() - make_interval(secs => s.cooldown_hours * 3600) then
    return json_build_object('ok', false, 'code', 'cooldown',
                             'next_allowed_at', last + make_interval(secs => s.cooldown_hours * 3600));
  end if;

  insert into public.check_ins (user_id, latitude, longitude, accuracy, distance_m, radius_m, gym_id, gym_name)
  values (uid, p_latitude, p_longitude, p_accuracy, round(d::numeric, 1), gym.radius_m, gym.id, gym.name)
  returning * into rec;

  return json_build_object('ok', true, 'check_in', row_to_json(rec));
end $$;

revoke all on function public.check_in(double precision, double precision, double precision) from public, anon;
grant execute on function public.check_in(double precision, double precision, double precision) to authenticated;

-- ----------------------------------------------------------------------------
-- Weekly rollover. Freezes every finished Monday→Sunday week into
-- weekly_results (count, pass/fail, the punishment in force at the time).
-- Idempotent and safe to call concurrently; the app calls it on load and you
-- can also schedule it with pg_cron (see README).
-- ----------------------------------------------------------------------------
create or replace function public.finalize_past_weeks() returns int
language plpgsql security definer set search_path = public as $$
declare
  s          public.settings;
  cur_week   date;
  wk         date;
  first_day  date;
  wid        uuid;
  n          int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('finalize_past_weeks'));
  select * into s from public.settings where id = 1;

  cur_week := date_trunc('week', now() at time zone s.timezone)::date;   -- Monday
  select min((created_at at time zone s.timezone)::date) into first_day from public.users;
  if first_day is null then return 0; end if;

  wk := date_trunc('week', first_day)::date;
  while wk < cur_week loop
    if not exists (select 1 from public.weeks where start_date = wk and finalized_at is not null) then
      insert into public.weeks (start_date, end_date, finalized_at)
      values (wk, wk + 6, now())
      on conflict (start_date) do update set finalized_at = coalesce(public.weeks.finalized_at, now())
      returning id into wid;

      insert into public.weekly_results (week_id, user_id, check_in_count, requirement, completed, punishment, exempt)
      select wid, u.id, count(c.id), coalesce(u.weekly_requirement, s.weekly_requirement),
             count(c.id) >= coalesce(u.weekly_requirement, s.weekly_requirement),
             case when count(c.id) < coalesce(u.weekly_requirement, s.weekly_requirement) and not u.paused then s.punishment end,
             u.paused
      from public.users u
      left join public.check_ins c
        on c.user_id = u.id
       and (c.checked_in_at at time zone s.timezone) >= wk
       and (c.checked_in_at at time zone s.timezone) <  wk + 7
      -- the week you join is a warm-up unless you joined on the Monday
      where (u.created_at at time zone s.timezone)::date <= wk
      group by u.id, u.weekly_requirement, u.paused
      on conflict (week_id, user_id) do nothing;

      -- Anyone short (and not paused) → the whole group owes the punishment.
      insert into public.punishments (week_id, punishment)
      select wid, s.punishment
      where exists (select 1 from public.weekly_results r where r.week_id = wid and not r.completed and not r.exempt)
      on conflict (week_id) do nothing;

      n := n + 1;
    end if;
    wk := wk + 7;
  end loop;
  return n;
end $$;

revoke all on function public.finalize_past_weeks() from public, anon;
grant execute on function public.finalize_past_weeks() to authenticated;

-- ----------------------------------------------------------------------------
-- Gym management
-- ----------------------------------------------------------------------------
create or replace function public.add_gym(p_name text, p_latitude double precision,
                                          p_longitude double precision, p_radius int default 150)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  rec public.gyms;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if (select count(*) from public.gyms where not archived) >= 25 then
    return json_build_object('ok', false, 'code', 'too_many');
  end if;
  insert into public.gyms (name, latitude, longitude, radius_m, status, created_by, approved_by)
  values (trim(p_name), p_latitude, p_longitude, p_radius,
          case when public.is_admin() then 'approved' else 'pending' end,
          uid,
          case when public.is_admin() then uid end)
  returning * into rec;
  return json_build_object('ok', true, 'gym', row_to_json(rec));
end $$;

-- Someone other than the person who added it has to vouch for a gym.
create or replace function public.approve_gym(p_gym uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g   public.gyms;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into g from public.gyms where id = p_gym and not archived;
  if g.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  if g.created_by = uid then return json_build_object('ok', false, 'code', 'own_gym'); end if;
  update public.gyms set status = 'approved', approved_by = uid where id = p_gym;
  return json_build_object('ok', true);
end $$;

-- Admin can edit any gym; the creator can edit theirs only while pending
-- (moving an approved gym would let someone relocate it to their couch).
create or replace function public.update_gym(p_gym uuid, p_name text, p_latitude double precision,
                                             p_longitude double precision, p_radius int)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g   public.gyms;
begin
  select * into g from public.gyms where id = p_gym and not archived;
  if g.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  -- Pending gyms: their creator or an admin. Approved gyms: only the owner can move them.
  if not (public.is_owner() or (g.status = 'pending' and (public.is_admin() or g.created_by = uid))) then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  update public.gyms
     set name = trim(p_name), latitude = p_latitude, longitude = p_longitude, radius_m = p_radius
   where id = p_gym;
  return json_build_object('ok', true);
end $$;

-- Archive instead of delete so past check-ins keep their gym.
create or replace function public.archive_gym(p_gym uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g   public.gyms;
begin
  select * into g from public.gyms where id = p_gym and not archived;
  if g.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  -- Owner: any. Admin: pending ones (turn down a bad request). Anyone: their own.
  if not (public.is_owner() or g.created_by = uid or (public.is_admin() and g.status = 'pending')) then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  update public.gyms set archived = true where id = p_gym;
  return json_build_object('ok', true);
end $$;

revoke all on function public.add_gym(text, double precision, double precision, int) from public, anon;
revoke all on function public.approve_gym(uuid) from public, anon;
revoke all on function public.update_gym(uuid, text, double precision, double precision, int) from public, anon;
revoke all on function public.archive_gym(uuid) from public, anon;
grant execute on function public.add_gym(text, double precision, double precision, int) to authenticated;
grant execute on function public.approve_gym(uuid) to authenticated;
grant execute on function public.update_gym(uuid, text, double precision, double precision, int) to authenticated;
grant execute on function public.archive_gym(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Admin: set one player's weekly goal (null = back to the club default).
-- Applies to the current week; finished weeks keep the goal they had.
-- ----------------------------------------------------------------------------
create or replace function public.set_player_requirement(p_user uuid, p_requirement int)
returns json language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  if p_requirement is not null and p_requirement not between 1 and 14 then
    return json_build_object('ok', false, 'code', 'bad_requirement');
  end if;
  update public.users set weekly_requirement = p_requirement where id = p_user;
  if not found then return json_build_object('ok', false, 'code', 'not_found'); end if;
  return json_build_object('ok', true);
end $$;
revoke all on function public.set_player_requirement(uuid, int) from public, anon;
grant execute on function public.set_player_requirement(uuid, int) to authenticated;

-- ----------------------------------------------------------------------------
-- Admin: pause / unpause a player. Paused players can still check in, but the
-- weeks they're paused for don't count (no punishment, streak frozen).
-- ----------------------------------------------------------------------------
create or replace function public.set_player_paused(p_user uuid, p_paused boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  -- Admins can't pause themselves (no dodging a punishment) or the owner.
  if not public.is_owner()
     and (p_user = auth.uid() or exists (select 1 from public.users where id = p_user and is_owner)) then
    return json_build_object('ok', false, 'code', 'not_allowed');
  end if;
  update public.users set paused = coalesce(p_paused, false) where id = p_user;
  if not found then return json_build_object('ok', false, 'code', 'not_found'); end if;
  return json_build_object('ok', true);
end $$;
revoke all on function public.set_player_paused(uuid, boolean) from public, anon;
grant execute on function public.set_player_paused(uuid, boolean) to authenticated;

-- Owner: make someone an admin, or take it away. The owner is always an admin.
create or replace function public.set_player_admin(p_user uuid, p_admin boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  if not exists (select 1 from public.users where id = p_user) then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  if exists (select 1 from public.users where id = p_user and is_owner) then
    return json_build_object('ok', false, 'code', 'owner');
  end if;
  update public.users set is_admin = coalesce(p_admin, false) where id = p_user;
  return json_build_object('ok', true);
end $$;
revoke all on function public.set_player_admin(uuid, boolean) from public, anon;
grant execute on function public.set_player_admin(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- Admin manual check-ins (for when someone forgot to tap the button)
-- ----------------------------------------------------------------------------

-- Re-count an already-frozen week after a manual add/remove, and keep the
-- group punishment in sync (fixing the only miss clears an owed punishment).
create or replace function app_private.refreeze_week(p_week date) returns void
language plpgsql security definer set search_path = public as $$
declare
  s   public.settings;
  wid uuid;
begin
  select * into s from public.settings where id = 1;
  select id into wid from public.weeks where start_date = p_week and finalized_at is not null;
  if wid is null then return; end if;   -- still the live week: nothing frozen yet

  update public.weekly_results r
     set check_in_count = sub.n,
         completed      = sub.n >= r.requirement,
         punishment     = case when sub.n >= r.requirement or r.exempt then null
                               else coalesce(r.punishment, s.punishment) end
    from (select u.id as user_id, count(c.id) as n
            from public.users u
            left join public.check_ins c
              on c.user_id = u.id
             and (c.checked_in_at at time zone s.timezone) >= p_week
             and (c.checked_in_at at time zone s.timezone) <  p_week + 7
           group by u.id) sub
   where r.week_id = wid and r.user_id = sub.user_id;

  if exists (select 1 from public.weekly_results where week_id = wid and not completed and not exempt) then
    insert into public.punishments (week_id, punishment)
    values (wid, coalesce((select max(punishment) from public.weekly_results where week_id = wid), s.punishment))
    on conflict (week_id) do nothing;
  else
    delete from public.punishments where week_id = wid and status = 'owed';
  end if;
end $$;
revoke all on function app_private.refreeze_week(date) from public, anon, authenticated;

-- p_gym: an approved club gym. Or leave it null and say which gym it was with
-- p_gym_name (and where, if known): that counts for this check-in only and
-- doesn't add a gym to the club.
drop function if exists public.admin_check_in(uuid, uuid, timestamptz, text);
create or replace function public.admin_check_in(p_user uuid, p_gym uuid,
                                                 p_at timestamptz default null, p_note text default null,
                                                 p_gym_name text default null,
                                                 p_latitude double precision default null,
                                                 p_longitude double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  at_ts timestamptz := coalesce(p_at, now());
  s     public.settings;
  g     public.gyms;
  clash timestamptz;
  rec   public.check_ins;
begin
  if not public.is_owner() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  if not exists (select 1 from public.users where id = p_user) then
    return json_build_object('ok', false, 'code', 'no_player');
  end if;
  if p_gym is null and trim(p_gym_name) <> '' then
    if char_length(trim(p_gym_name)) > 60
       or (p_latitude is null) <> (p_longitude is null)
       or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
      return json_build_object('ok', false, 'code', 'bad_gym');
    end if;
    g.name := trim(p_gym_name);
    g.latitude := p_latitude;
    g.longitude := p_longitude;
  else
    select * into g from public.gyms where id = p_gym and status = 'approved' and not archived;
    if g.id is null then
      return json_build_object('ok', false, 'code', 'no_gym');
    end if;
  end if;
  if at_ts > now() + interval '5 minutes' then
    return json_build_object('ok', false, 'code', 'future');
  end if;
  if at_ts < now() - interval '14 days' then
    return json_build_object('ok', false, 'code', 'too_old');
  end if;

  select * into s from public.settings where id = 1;
  perform pg_advisory_xact_lock(hashtext('check_in:' || p_user::text));

  -- Same cooldown as a normal check-in, in either direction, so the same
  -- visit can't be counted twice.
  select checked_in_at into clash
    from public.check_ins
   where user_id = p_user
     and abs(extract(epoch from checked_in_at - at_ts)) < s.cooldown_hours * 3600
   limit 1;
  if clash is not null then
    return json_build_object('ok', false, 'code', 'duplicate', 'existing_at', clash);
  end if;

  insert into public.check_ins (user_id, latitude, longitude, accuracy, distance_m, radius_m,
                                gym_id, gym_name, checked_in_at, manual, added_by, note)
  values (p_user, g.latitude, g.longitude, null, null, g.radius_m,
          g.id, g.name, at_ts, true, uid, nullif(trim(p_note), ''))
  returning * into rec;

  perform app_private.refreeze_week(date_trunc('week', at_ts at time zone s.timezone)::date);
  return json_build_object('ok', true, 'check_in', row_to_json(rec));
end $$;

-- Undo a manual check-in added by mistake. GPS check-ins can't be removed.
create or replace function public.admin_remove_check_in(p_check_in uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  s   public.settings;
  rec public.check_ins;
begin
  if not public.is_owner() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  delete from public.check_ins where id = p_check_in and manual returning * into rec;
  if rec.id is null then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  select * into s from public.settings where id = 1;
  perform app_private.refreeze_week(date_trunc('week', rec.checked_in_at at time zone s.timezone)::date);
  return json_build_object('ok', true);
end $$;

revoke all on function public.admin_check_in(uuid, uuid, timestamptz, text, text, double precision, double precision) from public, anon;
revoke all on function public.admin_remove_check_in(uuid) from public, anon;
grant execute on function public.admin_check_in(uuid, uuid, timestamptz, text, text, double precision, double precision) to authenticated;
grant execute on function public.admin_remove_check_in(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Punishment tracker: any player can mark the group punishment done (or undo).
-- ----------------------------------------------------------------------------
create or replace function public.set_punishment_done(p_week_start date, p_done boolean)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  rec public.punishments;
begin
  if uid is null or not exists (select 1 from public.users where id = uid) then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  perform public.finalize_past_weeks();

  update public.punishments p
     set status       = case when p_done then 'done' else 'owed' end,
         completed_at = case when p_done then now() end,
         completed_by = case when p_done then uid end
    from public.weeks w
   where w.id = p.week_id and w.start_date = p_week_start
  returning p.* into rec;

  if rec.id is null then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  return json_build_object('ok', true);
end $$;

revoke all on function public.set_punishment_done(date, boolean) from public, anon;
grant execute on function public.set_punishment_done(date, boolean) to authenticated;

-- Backfill: weeks finalized before the tracker existed.
insert into public.punishments (week_id, punishment)
select w.id, coalesce(max(r.punishment), (select punishment from public.settings where id = 1))
from public.weeks w
join public.weekly_results r on r.week_id = w.id
group by w.id
having bool_or(not r.completed and not r.exempt)
on conflict (week_id) do nothing;

-- ----------------------------------------------------------------------------
-- Daily challenges (e.g. 100 pushups a day). Honor system, no GPS.
-- ----------------------------------------------------------------------------
create table if not exists public.challenges (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 40),
  emoji        text not null default '💪' check (char_length(emoji) between 1 and 16),
  daily_target int  not null check (daily_target between 1 and 100000),
  unit         text not null default 'reps' check (char_length(unit) between 1 and 20),
  archived     boolean not null default false,
  created_by   uuid references public.users (id) on delete set null,
  created_at   timestamptz not null default now()
);

-- One row per logged set. `day` is the club-timezone date it counts for and
-- `target` is the challenge's target at the time, so changing the target
-- later doesn't rewrite past days.
create table if not exists public.challenge_logs (
  id           uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id      uuid not null references public.users (id) on delete cascade,
  amount       int  not null check (amount between 1 and 100000),
  target       int  not null,
  day          date not null,
  logged_at    timestamptz not null default now()
);
create index if not exists challenge_logs_day on public.challenge_logs (challenge_id, day);
create index if not exists challenge_logs_user on public.challenge_logs (user_id, day);

alter table public.challenges     enable row level security;
alter table public.challenge_logs enable row level security;

drop policy if exists "players read challenges" on public.challenges;
create policy "players read challenges" on public.challenges
  for select to authenticated using (public.is_player());
drop policy if exists "players read challenge logs" on public.challenge_logs;
create policy "players read challenge logs" on public.challenge_logs
  for select to authenticated using (public.is_player());
-- No write policies: everything goes through the functions below.

-- Start everyone off with the one the group asked for (only on a fresh install).
insert into public.challenges (name, emoji, daily_target, unit)
select 'Pushups', '💪', 100, 'reps'
where not exists (select 1 from public.challenges);

-- Log a set for yourself, today (club timezone).
-- (log_challenge is defined in the random-daily-challenge section below)

-- Undo one of your own sets from today or yesterday (fat-finger fixes).
create or replace function public.delete_challenge_log(p_log uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  tz  text;
  n   int;
begin
  select timezone into tz from public.settings where id = 1;
  delete from public.challenge_logs
   where id = p_log and user_id = uid
     and day >= (now() at time zone tz)::date - 1;
  get diagnostics n = row_count;
  if n = 0 then return json_build_object('ok', false, 'code', 'not_found'); end if;
  return json_build_object('ok', true);
end $$;

-- Any player can add a challenge or change one (name, emoji, target, unit).
-- (save_challenge is defined in the random-daily-challenge section below)

-- Retire a challenge. History is kept.
-- (archive_challenge is defined in the random-daily-challenge section below)

revoke all on function public.delete_challenge_log(uuid) from public, anon;
grant execute on function public.delete_challenge_log(uuid) to authenticated;

-- Live updates when a friend logs a set.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.challenge_logs;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.challenges;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Random daily challenge
-- ----------------------------------------------------------------------------
-- Whether the club does one random challenge a day (same for everyone) or
-- every challenge every day. sort_order is just the order they're listed in.
alter table public.challenges add column if not exists sort_order int not null default 0;
alter table public.settings add column if not exists challenge_rotation boolean not null default true;

-- The day's pick, saved the first time anyone opens the app that day, so it
-- can't change under people once they've started.
create table if not exists public.challenge_days (
  day          date primary key,
  challenge_id uuid not null references public.challenges(id),
  picked_at    timestamptz not null default now()
);
alter table public.challenge_days enable row level security;
drop policy if exists "players read challenge days" on public.challenge_days;
create policy "players read challenge days" on public.challenge_days
  for select to authenticated using (public.is_player());
-- No write policies: only todays_challenge() writes.

-- The club's calendar day right now.
create or replace function public.club_today() returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone timezone)::date from public.settings where id = 1;
$$;

-- Today's challenge: the saved pick, or a fresh random one (never yesterday's
-- when there's a choice). Re-picks if today's was retired. Null when the club
-- does every challenge every day, or has none.
create or replace function public.todays_challenge() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  today date := public.club_today();
  cur   uuid;
  prev  uuid;
begin
  if not coalesce((select challenge_rotation from public.settings where id = 1), false) then
    return null;
  end if;
  select d.challenge_id into cur
    from public.challenge_days d join public.challenges c on c.id = d.challenge_id
   where d.day = today and not c.archived;
  if cur is not null then return cur; end if;

  select challenge_id into prev from public.challenge_days where day = today - 1;
  select id into cur from public.challenges where not archived
   order by (id = prev) nulls first, random() limit 1;
  if cur is null then return null; end if;

  insert into public.challenge_days (day, challenge_id) values (today, cur)
  on conflict (day) do update set challenge_id = excluded.challenge_id, picked_at = now()
   where not exists (select 1 from public.challenges c where c.id = public.challenge_days.challenge_id and not c.archived);
  -- Someone else may have picked a moment earlier: theirs wins.
  select challenge_id into cur from public.challenge_days where day = today;
  return cur;
end $$;

-- Add the group's new ones (skip any that already exist by name).
insert into public.challenges (name, emoji, daily_target, unit)
select v.name, v.emoji, v.target, v.unit
from (values ('Sit-ups', '🤸', 100, 'reps'), ('Burpees', '🔥', 50, 'reps'), ('Abs', '⏱️', 10, 'min')) as v(name, emoji, target, unit)
where not exists (select 1 from public.challenges c where lower(c.name) = lower(v.name) and not c.archived);

-- First time only: list them Pushups, Sit-ups, Burpees, Abs, then anything else.
do $$
begin
  if not exists (select 1 from public.challenges where sort_order <> 0) then
    update public.challenges c
       set sort_order = o.rn
      from (select id, row_number() over (
              order by case lower(name) when 'pushups' then 0 when 'sit-ups' then 1 when 'burpees' then 2 when 'abs' then 3 else 4 end,
                       created_at) as rn
              from public.challenges) o
     where c.id = o.id;
  end if;
end $$;

-- Log a set for yourself, today. In random mode only today's challenge counts.
create or replace function public.log_challenge(p_challenge uuid, p_amount int)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  c     public.challenges;
  s     public.settings;
  today date;
  rec   public.challenge_logs;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into c from public.challenges where id = p_challenge and not archived;
  if c.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  if p_amount is null or p_amount < 1 or p_amount > 100000 then
    return json_build_object('ok', false, 'code', 'bad_amount');
  end if;
  select * into s from public.settings where id = 1;
  today := (now() at time zone s.timezone)::date;
  if s.challenge_rotation and c.id is distinct from public.todays_challenge() then
    return json_build_object('ok', false, 'code', 'not_today');
  end if;
  insert into public.challenge_logs (challenge_id, user_id, amount, target, day)
  values (c.id, uid, p_amount, c.daily_target, today)
  returning * into rec;
  return json_build_object('ok', true, 'log', row_to_json(rec));
end $$;

-- Add or edit a challenge. New ones are listed last.
create or replace function public.save_challenge(p_id uuid, p_name text, p_emoji text,
                                                 p_target int, p_unit text)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  rec public.challenges;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if p_id is null then
    if (select count(*) from public.challenges where not archived) >= 10 then
      return json_build_object('ok', false, 'code', 'too_many');
    end if;
    insert into public.challenges (name, emoji, daily_target, unit, created_by, sort_order)
    values (trim(p_name), coalesce(nullif(trim(p_emoji), ''), '💪'), p_target, coalesce(nullif(trim(p_unit), ''), 'reps'), uid,
            coalesce((select max(sort_order) + 1 from public.challenges), 0))
    returning * into rec;
  else
    update public.challenges
       set name = trim(p_name), emoji = coalesce(nullif(trim(p_emoji), ''), emoji),
           daily_target = p_target, unit = coalesce(nullif(trim(p_unit), ''), unit)
     where id = p_id and not archived
    returning * into rec;
    if rec.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  end if;
  return json_build_object('ok', true, 'challenge', row_to_json(rec));
end $$;

-- Retire a challenge (history kept). If it was today's, a new one gets picked.
create or replace function public.archive_challenge(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  update public.challenges set archived = true where id = p_id and not archived;
  if not found then return json_build_object('ok', false, 'code', 'not_found'); end if;
  return json_build_object('ok', true);
end $$;

-- Clean up the fixed-order rotation from an earlier draft of this file.
drop function if exists public.set_challenge_order(uuid[]);
drop function if exists public.rotation_pin(uuid, int);
drop function if exists public.rotation_index_of(uuid);
drop function if exists public.rotation_challenge_for(date);
alter table public.settings drop column if exists rotation_anchor_day;
alter table public.settings drop column if exists rotation_anchor_index;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.challenge_days;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

revoke all on table public.challenge_days from anon;
grant select on table public.challenge_days to authenticated;
revoke all on function public.club_today() from public, anon;
revoke all on function public.todays_challenge() from public, anon;
grant execute on function public.club_today() to authenticated;
grant execute on function public.todays_challenge() to authenticated;
revoke all on function public.log_challenge(uuid, int) from public, anon;
revoke all on function public.save_challenge(uuid, text, text, int, text) from public, anon;
revoke all on function public.archive_challenge(uuid) from public, anon;
grant execute on function public.log_challenge(uuid, int) to authenticated;
grant execute on function public.save_challenge(uuid, text, text, int, text) to authenticated;
grant execute on function public.archive_challenge(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Programs: 75 Hard, 75 Soft and shorter Hard/Soft runs. Honor system.
-- ----------------------------------------------------------------------------
-- One row per attempt. Each player runs their own; a Hard restart ends the
-- old row and starts a new one with attempt + 1.
create table if not exists public.programs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  strict      boolean not null default true,           -- Hard: a missed day means back to Day 1
  length_days int  not null check (length_days between 7 and 365),
  tasks       jsonb not null,                          -- [{"id","label","emoji"}], 1–10 items
  start_date  date not null,
  status      text not null default 'active' check (status in ('active', 'completed', 'failed', 'quit')),
  attempt     int  not null default 1,
  created_at  timestamptz not null default now(),
  ended_at    timestamptz
);
create index if not exists programs_user on public.programs (user_id, status);

-- Which tasks were ticked on each day of a run.
create table if not exists public.program_days (
  program_id uuid not null references public.programs (id) on delete cascade,
  day        date not null,
  done       text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (program_id, day)
);

alter table public.programs     enable row level security;
alter table public.program_days enable row level security;

drop policy if exists "players read programs" on public.programs;
create policy "players read programs" on public.programs
  for select to authenticated using (public.is_player());
drop policy if exists "players read program days" on public.program_days;
create policy "players read program days" on public.program_days
  for select to authenticated using (public.is_player());
-- No write policies: everything goes through the functions below.

-- Start a run for yourself (today or tomorrow, club timezone).
create or replace function public.start_program(p_name text, p_strict boolean, p_length int,
                                                p_tasks jsonb, p_start_tomorrow boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  tz    text;
  today date;
  prev  int;
  rec   public.programs;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if jsonb_typeof(p_tasks) <> 'array' or jsonb_array_length(p_tasks) not between 1 and 10
     or exists (select 1 from jsonb_array_elements(p_tasks) t
                 where coalesce(t ->> 'id', '') = '' or char_length(coalesce(t ->> 'label', '')) not between 1 and 80) then
    return json_build_object('ok', false, 'code', 'bad_tasks');
  end if;
  if p_length is null or p_length not between 7 and 365 then
    return json_build_object('ok', false, 'code', 'bad_length');
  end if;
  if (select count(*) from public.programs where user_id = uid and status = 'active') >= 3 then
    return json_build_object('ok', false, 'code', 'too_many');
  end if;
  select timezone into tz from public.settings where id = 1;
  today := (now() at time zone tz)::date;
  -- Attempt number counts previous runs of the same program name.
  select count(*) into prev from public.programs where user_id = uid and lower(name) = lower(trim(p_name));
  insert into public.programs (user_id, name, strict, length_days, tasks, start_date, attempt)
  values (uid, trim(p_name), p_strict, p_length, p_tasks,
          today + case when p_start_tomorrow then 1 else 0 end, prev + 1)
  returning * into rec;
  return json_build_object('ok', true, 'program', row_to_json(rec));
end $$;

-- Tick or untick one task. Only your own run, only today or yesterday
-- (yesterday stays open until it ends so a late tick still counts).
create or replace function public.toggle_program_task(p_program uuid, p_day date, p_task text, p_done boolean)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  tz    text;
  today date;
  p     public.programs;
begin
  select * into p from public.programs where id = p_program and user_id = uid and status = 'active';
  if p.id is null then return json_build_object('ok', false, 'code', 'not_found'); end if;
  select timezone into tz from public.settings where id = 1;
  today := (now() at time zone tz)::date;
  if p_day > today or p_day < today - 1 then
    return json_build_object('ok', false, 'code', 'locked');
  end if;
  if p_day < p.start_date or p_day > p.start_date + p.length_days - 1 then
    return json_build_object('ok', false, 'code', 'out_of_range');
  end if;
  if not exists (select 1 from jsonb_array_elements(p.tasks) t where t ->> 'id' = p_task) then
    return json_build_object('ok', false, 'code', 'bad_task');
  end if;

  insert into public.program_days (program_id, day, done)
  values (p.id, p_day, case when p_done then array[p_task] else '{}' end)
  on conflict (program_id, day) do update
    set done = case when p_done
                    then (select array_agg(distinct x) from unnest(public.program_days.done || p_task) x)
                    else array_remove(public.program_days.done, p_task) end,
        updated_at = now();
  return json_build_object('ok', true);
end $$;

-- Finish, give up, or record a failed run (before restarting).
create or replace function public.end_program(p_program uuid, p_status text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('completed', 'failed', 'quit') then
    return json_build_object('ok', false, 'code', 'bad_status');
  end if;
  update public.programs set status = p_status, ended_at = now()
   where id = p_program and user_id = auth.uid() and status = 'active';
  if not found then return json_build_object('ok', false, 'code', 'not_found'); end if;
  return json_build_object('ok', true);
end $$;

revoke all on function public.start_program(text, boolean, int, jsonb, boolean) from public, anon;
revoke all on function public.toggle_program_task(uuid, date, text, boolean) from public, anon;
revoke all on function public.end_program(uuid, text) from public, anon;
grant execute on function public.start_program(text, boolean, int, jsonb, boolean) to authenticated;
grant execute on function public.toggle_program_task(uuid, date, text, boolean) to authenticated;
grant execute on function public.end_program(uuid, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.programs;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.program_days;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Club chat
-- ----------------------------------------------------------------------------
create table if not exists public.messages (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 1000),
  deleted    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists messages_time on public.messages (created_at desc);

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id    uuid not null references public.users (id) on delete cascade,
  emoji      text not null check (emoji in ('👍', '🔥', '😂', '💀', '💪', '❤️')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

alter table public.messages          enable row level security;
alter table public.message_reactions enable row level security;

drop policy if exists "players read messages" on public.messages;
create policy "players read messages" on public.messages
  for select to authenticated using (public.is_player());
drop policy if exists "players read reactions" on public.message_reactions;
create policy "players read reactions" on public.message_reactions
  for select to authenticated using (public.is_player());
-- No write policies: everything goes through the functions below.

create or replace function public.send_message(p_body text)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  body text := btrim(p_body);
  rec  public.messages;
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if body is null or char_length(body) = 0 then
    return json_build_object('ok', false, 'code', 'empty');
  end if;
  if char_length(body) > 1000 then
    return json_build_object('ok', false, 'code', 'too_long');
  end if;
  -- Light flood guard: at most 10 messages per 30 seconds.
  if (select count(*) from public.messages where user_id = uid and created_at > now() - interval '30 seconds') >= 10 then
    return json_build_object('ok', false, 'code', 'slow_down');
  end if;
  insert into public.messages (user_id, body) values (uid, body) returning * into rec;
  return json_build_object('ok', true, 'message', row_to_json(rec));
end $$;

-- Delete your own message (the admin can delete any). Leaves a "deleted" stub.
create or replace function public.delete_message(p_message uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  update public.messages set deleted = true, body = '·'
   where id = p_message and not deleted and (user_id = auth.uid() or public.is_admin());
  if not found then return json_build_object('ok', false, 'code', 'not_found'); end if;
  delete from public.message_reactions where message_id = p_message;
  return json_build_object('ok', true);
end $$;

-- Add or remove one of your reactions on a message.
create or replace function public.toggle_reaction(p_message uuid, p_emoji text)
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not public.is_player() then
    return json_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if p_emoji not in ('👍', '🔥', '😂', '💀', '💪', '❤️') then
    return json_build_object('ok', false, 'code', 'bad_emoji');
  end if;
  if not exists (select 1 from public.messages where id = p_message and not deleted) then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  delete from public.message_reactions where message_id = p_message and user_id = uid and emoji = p_emoji;
  if not found then
    insert into public.message_reactions (message_id, user_id, emoji) values (p_message, uid, p_emoji);
  end if;
  return json_build_object('ok', true);
end $$;

revoke all on function public.send_message(text) from public, anon;
revoke all on function public.delete_message(uuid) from public, anon;
revoke all on function public.toggle_reaction(uuid, text) from public, anon;
grant execute on function public.send_message(text) to authenticated;
grant execute on function public.delete_message(uuid) to authenticated;
grant execute on function public.toggle_reaction(uuid, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.messages;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.message_reactions;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Live updates for the dashboard
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.check_ins;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.punishments;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.gyms;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Profile photos (migration 010): a public "avatars" bucket; players write only
-- in their own folder, the club owner in anyone's.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: players see" on storage.objects;
create policy "avatars: players see" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and public.is_player());

drop policy if exists "avatars: add own" on storage.objects;
create policy "avatars: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));

drop policy if exists "avatars: replace own" on storage.objects;
create policy "avatars: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()))
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));

drop policy if exists "avatars: delete own" on storage.objects;
create policy "avatars: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));

-- ----------------------------------------------------------------------------
-- Per-person punishment check-offs (migration 011): everyone who played that
-- week ticks off their own part; the week is done once they all have.
-- ----------------------------------------------------------------------------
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
