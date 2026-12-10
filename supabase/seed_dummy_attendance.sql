-- TEST DATA ONLY. Run in the Supabase SQL editor AFTER the 6 dummy users exist
-- (emails ending @example.com) and each has an office assigned.
-- Creates ~2 weeks of weekday attendance (about 1 in 8 days absent) plus a walking
-- route for India users, so the dashboard, reports and route map have something to show.

with base as (
  select p.id as uid, o.id as oid, o.timezone as tz, o.lat, o.lng, o.track_route,
         d::date as wd, random() as r_abs, random() as r_in, random() as r_len
  from profiles p
  join auth.users u on u.id = p.id
  join offices o on o.id = p.office_id
  cross join generate_series(current_date - 14, current_date - 1, interval '1 day') d
  where u.email like '%@example.com' and extract(isodow from d) < 6
)
insert into attendance (user_id, office_id, work_date, status, sign_in_at, sign_in_lat, sign_in_lng,
                        sign_in_distance_m, sign_out_at, sign_out_lat, sign_out_lng, sign_out_distance_m, note)
select uid, oid, wd,
  case when r_abs < 0.125 then 'absent' else 'present' end,
  case when r_abs >= 0.125 then ((wd + time '08:50') + (r_in * 45) * interval '1 minute') at time zone tz end,
  case when r_abs >= 0.125 then lat + 0.00005 end,
  case when r_abs >= 0.125 then lng + 0.00005 end,
  case when r_abs >= 0.125 then 8 end,
  case when r_abs >= 0.125 then ((wd + time '08:50') + (r_in * 45 + 430 + r_len * 90) * interval '1 minute') at time zone tz end,
  case when r_abs >= 0.125 then lat - 0.00005 end,
  case when r_abs >= 0.125 then lng - 0.00005 end,
  case when r_abs >= 0.125 then 9 end,
  'dummy test data'
from base
on conflict (user_id, work_date) do nothing;

-- walking route for India users on every present day (31 points, about 15 min apart)
insert into route_points (attendance_id, user_id, lat, lng, accuracy, recorded_at)
select a.id, a.user_id,
       o.lat + 0.0015 * sin(n / 5.0) + n * 0.00004,
       o.lng + 0.0015 * cos(n / 5.0) - 0.0015,
       10, a.sign_in_at + n * interval '15 minutes'
from attendance a
join offices o on o.id = a.office_id and o.track_route
cross join generate_series(0, 30) n
where a.note = 'dummy test data' and a.sign_in_at is not null
  and a.sign_in_at + n * interval '15 minutes' < a.sign_out_at;

-- CLEAN UP when finished testing (deletes only the dummy rows and users):
--   delete from attendance where note = 'dummy test data';
--   delete from auth.users where email like '%@example.com';
