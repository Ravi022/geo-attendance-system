-- GeoAttend: requests + permissions + sessions. One script, safe to run more than once.

-- 1) leave / half-day / correction requests -------------------------------------------
create table if not exists public.attendance_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  work_date   date not null,
  type        text not null check (type in ('leave','half_day','correction')),
  reason      text not null check (length(reason) between 3 and 500),
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note  text,
  decided_by  uuid references public.profiles(id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists attendance_requests_one_pending
  on public.attendance_requests (user_id, work_date) where status = 'pending';
create index if not exists attendance_requests_status_idx
  on public.attendance_requests (status, created_at desc);

alter table public.attendance_requests enable row level security;
drop policy if exists req_read on public.attendance_requests;
create policy req_read on public.attendance_requests for select to authenticated
  using (user_id = auth.uid() or is_admin());

-- 2) per-employee permissions (both OFF by default) -----------------------------------
alter table public.profiles
  add column if not exists allow_multiple_sessions boolean not null default false,
  add column if not exists allow_requests          boolean not null default false;

-- 3) sessions: one row per sign-in/sign-out pair ---------------------------------------
create table if not exists public.attendance_sessions (
  id                   uuid primary key default gen_random_uuid(),
  attendance_id        uuid not null references public.attendance(id) on delete cascade,
  user_id              uuid not null references public.profiles(id) on delete cascade,
  sign_in_at           timestamptz not null,
  sign_in_lat          double precision,
  sign_in_lng          double precision,
  sign_in_distance_m   real,
  sign_out_at          timestamptz,
  sign_out_lat         double precision,
  sign_out_lng         double precision,
  sign_out_distance_m  real,
  created_at           timestamptz not null default now()
);
create index if not exists attendance_sessions_att on public.attendance_sessions (attendance_id, sign_in_at);

alter table public.attendance_sessions enable row level security;
drop policy if exists sess_read on public.attendance_sessions;
create policy sess_read on public.attendance_sessions for select to authenticated
  using (user_id = auth.uid() or is_admin());

-- copy existing records (only the newest unfinished sign-in per person stays open)
insert into public.attendance_sessions
  (attendance_id, user_id, sign_in_at, sign_in_lat, sign_in_lng, sign_in_distance_m,
   sign_out_at, sign_out_lat, sign_out_lng, sign_out_distance_m)
select a.id, a.user_id, a.sign_in_at, a.sign_in_lat, a.sign_in_lng, a.sign_in_distance_m,
       a.sign_out_at, a.sign_out_lat, a.sign_out_lng, a.sign_out_distance_m
from public.attendance a
where a.sign_in_at is not null
  and not exists (select 1 from public.attendance_sessions s where s.attendance_id = a.id)
  and (a.sign_out_at is not null
       or a.id = (select b.id from public.attendance b
                  where b.user_id = a.user_id and b.sign_in_at is not null and b.sign_out_at is null
                  order by b.work_date desc limit 1));

create unique index if not exists attendance_sessions_one_open
  on public.attendance_sessions (user_id) where sign_out_at is null;

-- 4) sign in ----------------------------------------------------------------------------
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
  select * into rec from attendance where user_id = prof.id and work_date = wd for update;

  if found and rec.sign_in_at is not null then
    if not prof.allow_multiple_sessions then
      raise exception 'You have already signed in today. Only one sign-in per day is allowed; ask your admin if you need another.';
    end if;
    if exists (select 1 from attendance_sessions where user_id = prof.id and sign_out_at is null) then
      raise exception 'You are already signed in';
    end if;
    update attendance set sign_out_at = null, sign_out_lat = null, sign_out_lng = null,
           sign_out_distance_m = null, status = 'present'
     where id = rec.id returning * into rec;
  else
    insert into attendance (user_id, office_id, work_date, sign_in_at, sign_in_lat, sign_in_lng, sign_in_distance_m, status)
    values (prof.id, off.id, wd, now(), p_lat, p_lng, d, 'present')
    on conflict (user_id, work_date) do update
      set sign_in_at = excluded.sign_in_at, sign_in_lat = excluded.sign_in_lat,
          sign_in_lng = excluded.sign_in_lng, sign_in_distance_m = excluded.sign_in_distance_m,
          status = 'present', office_id = excluded.office_id
    returning * into rec;
  end if;

  insert into attendance_sessions (attendance_id, user_id, sign_in_at, sign_in_lat, sign_in_lng, sign_in_distance_m)
  values (rec.id, prof.id, now(), p_lat, p_lng, d);
  return rec;
end $$;

-- 5) sign out ---------------------------------------------------------------------------
create or replace function public.sign_out(p_lat double precision, p_lng double precision, p_accuracy real)
returns attendance language plpgsql security definer set search_path = public as $$
declare
  prof profiles; off offices; d double precision; rec attendance; sess attendance_sessions;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
  select * into off from offices where id = prof.office_id;

  select * into sess from attendance_sessions
   where user_id = prof.id and sign_out_at is null order by sign_in_at desc limit 1 for update;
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

  update attendance_sessions set sign_out_at = now(), sign_out_lat = p_lat, sign_out_lng = p_lng,
         sign_out_distance_m = d where id = sess.id;
  update attendance set sign_out_at = now(), sign_out_lat = p_lat, sign_out_lng = p_lng,
         sign_out_distance_m = d where id = sess.attendance_id returning * into rec;
  return rec;
end $$;

-- 6) requests: employee sends (needs permission), admin decides --------------------------
create or replace function public.request_attendance(p_date date, p_type text, p_reason text)
returns attendance_requests language plpgsql security definer set search_path = public as $$
declare prof profiles; rec attendance_requests;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
  if not prof.allow_requests then
    raise exception 'Leave and correction requests are not enabled for your account. Ask your admin.';
  end if;
  if p_type not in ('leave','half_day','correction') then raise exception 'Invalid request type'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Please give a reason'; end if;
  if p_date < current_date - 30 or p_date > current_date + 90 then
    raise exception 'Date must be within the last 30 days or the next 90 days';
  end if;
  if p_type = 'correction' and p_date > current_date then
    raise exception 'Corrections are for past days only';
  end if;
  if exists (select 1 from attendance_requests
             where user_id = prof.id and work_date = p_date and status = 'pending') then
    raise exception 'You already have a pending request for this day';
  end if;
  insert into attendance_requests (user_id, work_date, type, reason)
  values (prof.id, p_date, p_type, trim(p_reason)) returning * into rec;
  return rec;
end $$;

create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns attendance_requests language plpgsql security definer set search_path = public as $$
declare rec attendance_requests;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into rec from attendance_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Request not found or already decided'; end if;

  update attendance_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         admin_note = p_note, decided_by = auth.uid(), decided_at = now()
   where id = p_id returning * into rec;

  if p_approve then
    perform admin_mark(rec.user_id, rec.work_date,
      case rec.type when 'leave' then 'leave' when 'half_day' then 'half_day' else 'present' end,
      'Approved request: ' || rec.reason);
  end if;
  return rec;
end $$;

revoke execute on function public.request_attendance(date, text, text) from public, anon;
revoke execute on function public.decide_request(uuid, boolean, text) from public, anon;
grant  execute on function public.request_attendance(date, text, text) to authenticated;
grant  execute on function public.decide_request(uuid, boolean, text) to authenticated;

-- 7) report view: worked time = sum of sessions ------------------------------------------
create or replace view public.attendance_report with (security_invoker = true) as
select a.id, a.user_id, p.full_name, a.office_id, o.name as office_name, a.work_date, a.status,
       a.sign_in_at, a.sign_in_lat, a.sign_in_lng, a.sign_in_distance_m,
       a.sign_out_at, a.sign_out_lat, a.sign_out_lng, a.sign_out_distance_m,
       a.note, a.marked_by, o.required_minutes,
       coalesce(
         (select round(sum(extract(epoch from (s.sign_out_at - s.sign_in_at))) / 60)::int
            from attendance_sessions s where s.attendance_id = a.id and s.sign_out_at is not null),
         case when a.sign_in_at is not null and a.sign_out_at is not null
              then round(extract(epoch from (a.sign_out_at - a.sign_in_at)) / 60)::int end
       ) as worked_minutes,
       case when a.sign_in_at is not null
            then greatest(0, round(extract(epoch from
                 ((a.sign_in_at at time zone o.timezone)::time - o.work_start)) / 60))::int end as late_minutes,
       (select count(*) from attendance_sessions s where s.attendance_id = a.id)::int as session_count
from attendance a
join profiles p on p.id = a.user_id
left join offices o on o.id = a.office_id;
