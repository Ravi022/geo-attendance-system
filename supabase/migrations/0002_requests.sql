-- Leave / half-day / correction requests. Run in the Supabase SQL editor AFTER 0001.
-- Employees create requests through request_attendance(); admins decide through decide_request().
-- Approving applies the result to the attendance table via admin_mark().

create table public.attendance_requests (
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
create unique index attendance_requests_one_pending
  on public.attendance_requests (user_id, work_date) where status = 'pending';
create index on public.attendance_requests (status, created_at desc);

alter table public.attendance_requests enable row level security;
create policy req_read  on public.attendance_requests for select to authenticated
  using (user_id = auth.uid() or is_admin());
-- no insert/update policies on purpose: all writes go through the functions below.

create or replace function public.request_attendance(p_date date, p_type text, p_reason text)
returns attendance_requests language plpgsql security definer set search_path = public as $$
declare prof profiles; rec attendance_requests;
begin
  select * into prof from profiles where id = auth.uid() and active;
  if not found then raise exception 'Account inactive'; end if;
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

revoke execute on function public.request_attendance, public.decide_request from public, anon;
grant  execute on function public.request_attendance, public.decide_request to authenticated;
