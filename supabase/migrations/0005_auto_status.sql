-- Automatic present/absent from hours worked. Run AFTER 0004. Safe to run more than once.
--   worked < min_present_percent of office hours  -> absent
--   worked >= that                                -> present
--   signed in, never signed out, day is over      -> absent
--   signed in today and still working             -> present (in progress)
--   admin override (marked_by set, incl. approved requests) always wins.

alter table public.offices
  add column if not exists min_present_percent int not null default 50
  check (min_present_percent between 0 and 100);

create or replace function public.fmt_minutes(m int)
returns text language sql immutable as $$
  select case when m is null then '—' else (m / 60) || 'h ' || lpad((m % 60)::text, 2, '0') || 'm' end
$$;

create or replace view public.attendance_report with (security_invoker = true) as
select a.id, a.user_id, p.full_name, a.office_id, o.name as office_name, a.work_date,
       case
         when a.marked_by is not null or a.sign_in_at is null then a.status
         when a.sign_out_at is null then case when t.is_past then 'absent' else 'present' end
         when coalesce(w.worked, 0) >= t.need then 'present'
         else 'absent'
       end as status,
       a.sign_in_at, a.sign_in_lat, a.sign_in_lng, a.sign_in_distance_m,
       a.sign_out_at, a.sign_out_lat, a.sign_out_lng, a.sign_out_distance_m,
       a.note, a.marked_by, o.required_minutes,
       w.worked as worked_minutes,
       case when a.sign_in_at is not null
            then greatest(0, round(extract(epoch from
                 ((a.sign_in_at at time zone o.timezone)::time - o.work_start)) / 60))::int end as late_minutes,
       coalesce(w.n, 0) as session_count,
       coalesce(o.min_present_percent, 50) as min_present_percent,
       case
         when a.marked_by is not null then 'Set by admin'
         when a.sign_in_at is null then null
         when a.sign_out_at is null then case when t.is_past then 'Absent: no sign-out recorded' else 'In progress' end
         when coalesce(w.worked, 0) >= t.need then 'Present: worked ' || fmt_minutes(w.worked) || ' (minimum ' || fmt_minutes(t.need) || ')'
         else 'Absent: worked ' || fmt_minutes(w.worked) || ', minimum is ' || fmt_minutes(t.need)
       end as status_reason
from attendance a
join profiles p on p.id = a.user_id
left join offices o on o.id = a.office_id
left join lateral (
  select coalesce(
           round(sum(extract(epoch from (s.sign_out_at - s.sign_in_at))) / 60)::int,
           case when a.sign_in_at is not null and a.sign_out_at is not null
                then round(extract(epoch from (a.sign_out_at - a.sign_in_at)) / 60)::int end) as worked,
         count(*)::int as n
  from attendance_sessions s where s.attendance_id = a.id
) w on true
left join lateral (
  select ceil(coalesce(o.required_minutes, 480) * coalesce(o.min_present_percent, 50) / 100.0)::int as need,
         a.work_date < (now() at time zone coalesce(o.timezone, 'UTC'))::date as is_past
) t on true;
