-- GeoAttend schema. Run in Supabase SQL editor (or `supabase db push`).
-- All geofence checks happen SERVER-SIDE in sign_in()/sign_out(), so a
-- tampered app cannot fake "inside the office".

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table public.offices (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  country            text not null check (country in ('UK','IN')),
  timezone           text not null default 'Europe/London',
  lat                double precision not null,
  lng                double precision not null,
  -- 50 m DIAMETER = 25 m RADIUS. Admin can change it any time.
  radius_m           real not null default 25 check (radius_m > 0),
  max_accuracy_m     real not null default 30,   -- reject fixes worse than this
  work_start         time not null default '09:00',
  required_minutes   int  not null default 480,  -- office-hour duration
  require_geofence_signout boolean not null default true,
  track_route        boolean not null default false, -- India offices: true
  track_interval_s   int  not null default 60,
  created_at         timestamptz not null default now()
);

create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text,
  role       text not null default 'employee' check (role in ('admin','employee')),
  office_id  uuid references public.offices(id),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.attendance (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles(id) on delete cascade,
  office_id            uuid references public.offices(id),
  work_date            date not null,
  sign_in_at           timestamptz,
  sign_in_lat          double precision,
  sign_in_lng          double precision,
  sign_in_distance_m   real,
  sign_out_at          timestamptz,
  sign_out_lat         double precision,
  sign_out_lng         double precision,
  sign_out_distance_m  real,
  status               text not null default 'present'
                       check (status in ('present','absent','half_day','leave')),
  note                 text,
  marked_by            uuid references public.profiles(id), -- set when admin overrides
  created_at           timestamptz not null default now(),
  unique (user_id, work_date)
);
create index on public.attendance (work_date);

create table public.route_points (
  id            bigint generated always as identity primary key,
  attendance_id uuid not null references public.attendance(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  lat           double precision not null,
  lng           double precision not null,
  accuracy      real,
  recorded_at   timestamptz not null
);
create index on public.route_points (attendance_id, recorded_at);

-- --------------------------------------------------------------- helpers
create or replace function public.distance_m(lat1 double precision, lng1 double precision,
                                             lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active);
$$;

-- auto-create a profile when someone signs up
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------- employee actions
create or replace function public.sign_in(p_lat double precision, p_lng double precision, p_accuracy real)
returns attendance language plpgsql security definer set search_path = public as $$
declare
  prof profiles; off offices; d double precision; wd date; rec attendance;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
  select * into off from offices where id = prof.office_id;
  if not found then raise exception 'No office assigned. Ask your admin.'; end if;

  if p_accuracy is null or p_accuracy > off.max_accuracy_m then
    raise exception 'GPS accuracy too low (% m). Move to open sky and retry.', round(coalesce(p_accuracy, 9999)::numeric);
  end if;
  d := distance_m(p_lat, p_lng, off.lat, off.lng);
  if d > off.radius_m then
    raise exception 'You are % m from the office. Must be within % m.', round(d::numeric), off.radius_m;
  end if;

  wd := (now() at time zone off.timezone)::date;
  select * into rec from attendance where user_id = prof.id and work_date = wd;
  if found and rec.sign_in_at is not null then raise exception 'Already signed in today'; end if;

  insert into attendance (user_id, office_id, work_date, sign_in_at, sign_in_lat, sign_in_lng, sign_in_distance_m, status)
  values (prof.id, off.id, wd, now(), p_lat, p_lng, d, 'present')
  on conflict (user_id, work_date) do update
    set sign_in_at = excluded.sign_in_at, sign_in_lat = excluded.sign_in_lat,
        sign_in_lng = excluded.sign_in_lng, sign_in_distance_m = excluded.sign_in_distance_m,
        status = 'present', office_id = excluded.office_id
  returning * into rec;
  return rec;
end $$;

create or replace function public.sign_out(p_lat double precision, p_lng double precision, p_accuracy real)
returns attendance language plpgsql security definer set search_path = public as $$
declare
  prof profiles; off offices; d double precision; rec attendance;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
  select * into off from offices where id = prof.office_id;
  select * into rec from attendance
    where user_id = prof.id and sign_in_at is not null and sign_out_at is null
    order by work_date desc limit 1;
  if not found then raise exception 'You are not signed in'; end if;

  d := distance_m(p_lat, p_lng, off.lat, off.lng);
  if off.require_geofence_signout then
    if p_accuracy is null or p_accuracy > off.max_accuracy_m then
      raise exception 'GPS accuracy too low (% m). Move to open sky and retry.', round(coalesce(p_accuracy, 9999)::numeric);
    end if;
    if d > off.radius_m then
      raise exception 'You are % m from the office. Must be within % m to sign out.', round(d::numeric), off.radius_m;
    end if;
  end if;

  update attendance set sign_out_at = now(), sign_out_lat = p_lat, sign_out_lng = p_lng,
         sign_out_distance_m = d
   where id = rec.id returning * into rec;
  return rec;
end $$;

-- batch upload of route points (app buffers offline, uploads in batches)
create or replace function public.add_route_points(p_attendance_id uuid, p_points jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from attendance a join offices o on o.id = a.office_id
                 where a.id = p_attendance_id and a.user_id = auth.uid()
                   and o.track_route and a.sign_in_at is not null
                   and (a.sign_out_at is null or a.sign_out_at > now() - interval '15 minutes'))
  then raise exception 'Tracking not allowed for this attendance'; end if;

  insert into route_points (attendance_id, user_id, lat, lng, accuracy, recorded_at)
  select p_attendance_id, auth.uid(), (x->>'lat')::float8, (x->>'lng')::float8,
         (x->>'accuracy')::real, (x->>'t')::timestamptz
  from jsonb_array_elements(p_points) x;
  get diagnostics n = row_count;
  return n;
end $$;

-- --------------------------------------------------------- admin actions
create or replace function public.admin_mark(p_user uuid, p_date date, p_status text, p_note text default null)
returns attendance language plpgsql security definer set search_path = public as $$
declare rec attendance; oid uuid;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select office_id into oid from profiles where id = p_user;
  insert into attendance (user_id, office_id, work_date, status, note, marked_by)
  values (p_user, oid, p_date, p_status, p_note, auth.uid())
  on conflict (user_id, work_date) do update
    set status = excluded.status, note = excluded.note, marked_by = auth.uid()
  returning * into rec;
  return rec;
end $$;

-- ------------------------------------------------------------- analytics
create or replace view public.attendance_report with (security_invoker = true) as
select a.id, a.user_id, p.full_name, a.office_id, o.name as office_name, a.work_date, a.status,
       a.sign_in_at, a.sign_in_lat, a.sign_in_lng, a.sign_in_distance_m,
       a.sign_out_at, a.sign_out_lat, a.sign_out_lng, a.sign_out_distance_m,
       a.note, a.marked_by, o.required_minutes,
       case when a.sign_in_at is not null and a.sign_out_at is not null
            then round(extract(epoch from (a.sign_out_at - a.sign_in_at)) / 60)::int end as worked_minutes,
       case when a.sign_in_at is not null
            then greatest(0, round(extract(epoch from
                 ((a.sign_in_at at time zone o.timezone)::time - o.work_start)) / 60))::int end as late_minutes
from attendance a
join profiles p on p.id = a.user_id
left join offices o on o.id = a.office_id;

-- per-employee summary for a date range
create or replace function public.employee_summary(p_from date, p_to date)
returns table (user_id uuid, full_name text, days_present int, days_absent int, days_half int,
               total_worked_minutes int, avg_worked_minutes int, late_days int, short_days int)
language sql stable security invoker as $$
  select r.user_id, r.full_name,
    count(*) filter (where r.status = 'present')::int,
    count(*) filter (where r.status = 'absent')::int,
    count(*) filter (where r.status = 'half_day')::int,
    coalesce(sum(r.worked_minutes), 0)::int,
    coalesce(round(avg(r.worked_minutes)), 0)::int,
    count(*) filter (where r.late_minutes > 0)::int,
    count(*) filter (where r.worked_minutes is not null and r.worked_minutes < r.required_minutes)::int
  from attendance_report r
  where r.work_date between p_from and p_to
  group by r.user_id, r.full_name
  order by r.full_name;
$$;

-- distance walked (metres) for one attendance record, from stored route points
create or replace function public.route_distance_m(p_attendance uuid)
returns double precision language sql stable security invoker as $$
  select coalesce(sum(distance_m(prev_lat, prev_lng, lat, lng)), 0) from (
    select lat, lng, lag(lat) over w as prev_lat, lag(lng) over w as prev_lng
    from route_points where attendance_id = p_attendance
    window w as (order by recorded_at)) s
  where prev_lat is not null;
$$;

-- ------------------------------------------------------------------- RLS
alter table offices      enable row level security;
alter table profiles     enable row level security;
alter table attendance   enable row level security;
alter table route_points enable row level security;

create policy offices_read   on offices for select to authenticated using (true);
create policy offices_admin  on offices for all    to authenticated using (is_admin()) with check (is_admin());

create policy profiles_read  on profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy profiles_admin on profiles for all    to authenticated using (is_admin()) with check (is_admin());

create policy att_read       on attendance for select to authenticated using (user_id = auth.uid() or is_admin());
create policy att_admin      on attendance for all    to authenticated using (is_admin()) with check (is_admin());

create policy route_read     on route_points for select to authenticated using (user_id = auth.uid() or is_admin());
-- employees can only write via add_route_points(); no insert policy on purpose.

revoke execute on function public.admin_mark from public, anon;
grant  execute on function public.sign_in, public.sign_out, public.add_route_points, public.admin_mark to authenticated;

-- ------------------------------------------------------------- retention
-- Keeps the free 500 MB DB from filling up. Enable pg_cron in Supabase
-- (Database > Extensions) then run:
--   select cron.schedule('purge-route-points', '0 3 * * *',
--     $$ delete from public.route_points where recorded_at < now() - interval '60 days' $$);
