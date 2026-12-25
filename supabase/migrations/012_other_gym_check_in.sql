-- ============================================================================
-- Manual check-ins at any gym. Already part of schema.sql; run this file once
-- if you set up the database before it existed. Idempotent.
--
-- The club owner can check someone in at a gym that isn't on the club's list
-- (on vacation, say) by typing its name. It counts like any other check-in.
-- ============================================================================

-- A manual check-in can be at a gym that isn't one of the club's: gym_id is null,
-- gym_name is what the owner typed, and the location is optional. A check-in
-- made with the button always has one.
alter table public.check_ins alter column latitude drop not null;
alter table public.check_ins alter column longitude drop not null;
alter table public.check_ins drop constraint if exists check_ins_location;
alter table public.check_ins add constraint check_ins_location
  check ((latitude is null) = (longitude is null) and (latitude is not null or manual));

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

revoke all on function public.admin_check_in(uuid, uuid, timestamptz, text, text, double precision, double precision) from public, anon;
grant execute on function public.admin_check_in(uuid, uuid, timestamptz, text, text, double precision, double precision) to authenticated;
