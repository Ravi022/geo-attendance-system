-- Per-employee feature switches the admin controls. Run AFTER run_0002_and_0003.sql. Safe to run more than once.
--   allow_multiple_sessions : (already exists) several sign-in/out pairs per day
--   allow_leave             : employee may send leave / half-day requests          default OFF
--   allow_correction        : employee may send attendance-correction requests     default OFF
--   allow_monthly_view      : employee sees the monthly attendance screen          default ON
--   allow_route_view        : employee sees their own recorded route (India)       default ON

alter table public.profiles
  add column if not exists allow_leave        boolean not null default false,
  add column if not exists allow_correction   boolean not null default false,
  add column if not exists allow_monthly_view boolean not null default true,
  add column if not exists allow_route_view   boolean not null default true;

-- carry over the old single "allow_requests" switch, then remove it
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'allow_requests') then
    update public.profiles set allow_leave = allow_requests, allow_correction = allow_requests;
    alter table public.profiles drop column allow_requests;
  end if;
end $$;

-- the server enforces the request permissions per type
create or replace function public.request_attendance(p_date date, p_type text, p_reason text)
returns attendance_requests language plpgsql security definer set search_path = public as $$
declare prof profiles; rec attendance_requests;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
  if p_type not in ('leave','half_day','correction') then raise exception 'Invalid request type'; end if;
  if p_type in ('leave','half_day') and not prof.allow_leave then
    raise exception 'Leave requests are not enabled for your account. Ask your admin.';
  end if;
  if p_type = 'correction' and not prof.allow_correction then
    raise exception 'Correction requests are not enabled for your account. Ask your admin.';
  end if;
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

-- employees can read their own route only when the admin allows it (admins always can)
drop policy if exists route_read on public.route_points;
create policy route_read on public.route_points for select to authenticated
  using (
    is_admin()
    or (user_id = auth.uid()
        and coalesce((select allow_route_view from public.profiles where id = auth.uid()), false))
  );
