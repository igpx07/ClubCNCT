create extension if not exists pgcrypto;

create type public.platform_role as enum ('student','admin');
create type public.club_member_role as enum ('member','event_volunteer');
create type public.application_status as enum ('pending','approved','rejected');
create type public.recruitment_status as enum ('closed','scheduled','open');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '', email text not null,
  usn text, department text, academic_year text,
  platform_role public.platform_role not null default 'student',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.clubs (
  id uuid primary key default gen_random_uuid(), name text not null, slug text not null unique,
  category text not null default 'Other', short_description text not null default '', description text not null default '',
  mission text, activities text[] not null default '{}', achievements text[] not null default '{}', interests text[] not null default '{}',
  logo_url text, cover_url text, social_links jsonb not null default '{}',
  verified boolean not null default false, is_active boolean not null default true,
  recruitment_status public.recruitment_status not null default 'closed', recruitment_opens_at timestamptz,
  recruitment_closes_at timestamptz, recruitment_manually_closed boolean not null default false, google_form_url text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (recruitment_closes_at is null or recruitment_opens_at is null or recruitment_closes_at > recruitment_opens_at)
);
create table public.club_manager_assignments (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade, role text not null default 'manager' check (role in ('manager','owner')),
  created_at timestamptz not null default now(), unique(user_id,club_id)
);
create table public.applications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade, status public.application_status not null default 'pending',
  source text not null default 'google_form' check (source in ('google_form','manager_recorded')),
  response_reference text, remarks text, reviewed_by uuid references public.profiles(id), reviewed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(user_id,club_id)
);
create table public.memberships (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade, role public.club_member_role not null default 'member',
  status text not null default 'active' check (status in ('active','suspended','ended')),
  created_at timestamptz not null default now(), unique(user_id,club_id)
);
create table public.events (
  id uuid primary key default gen_random_uuid(), club_id uuid not null references public.clubs(id) on delete cascade,
  title text not null, description text not null default '', category text not null default 'Other', poster_url text,
  starts_at timestamptz not null, ends_at timestamptz not null, venue text not null,
  registration_url text, registration_opens_at timestamptz, registration_closes_at timestamptz,
  capacity integer check (capacity is null or capacity > 0), eligibility text, coordinator text, contact_email text,
  rules text, materials text, speaker text, schedule jsonb not null default '[]', social_links jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','published','cancelled')),
  created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create table public.notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
  club_id uuid references public.clubs(id) on delete cascade, title text not null, message text not null,
  notification_type text not null default 'general', target_url text, is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(), club_id uuid not null references public.clubs(id) on delete cascade,
  title text not null, content text not null, created_by uuid not null references public.profiles(id), created_at timestamptz not null default now()
);
create index applications_club_status_idx on public.applications(club_id,status,created_at desc);
create index memberships_user_idx on public.memberships(user_id,status);
create index events_start_idx on public.events(status,starts_at);
create index notifications_user_unread_idx on public.notifications(user_id,is_read,created_at desc);
create index manager_assignments_club_idx on public.club_manager_assignments(club_id,user_id);

create function public.is_platform_admin() returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin'); $$;
create function public.manages_club(target uuid) returns boolean language sql stable security definer set search_path=public as $$
 select public.is_platform_admin() or exists(select 1 from public.club_manager_assignments where user_id=auth.uid() and club_id=target); $$;
create function public.set_recruitment_window(p_club_id uuid,p_open boolean,p_opens_at timestamptz,p_closes_at timestamptz,p_form_url text)
returns public.clubs language plpgsql security definer set search_path=public as $$
declare c public.clubs; begin
 if not public.manages_club(p_club_id) then raise exception 'Not authorized for this club'; end if;
 if p_opens_at is not null and p_closes_at is not null and p_closes_at<=p_opens_at then raise exception 'Closing date must follow opening date'; end if;
 if p_open and (p_form_url is null or p_form_url !~* '^https://(docs\.)?google\.com/forms/') then raise exception 'Enter a valid Google Forms URL'; end if;
 update public.clubs set recruitment_status=case when not p_open then 'closed'::public.recruitment_status when p_opens_at is not null and p_opens_at>now() then 'scheduled'::public.recruitment_status else 'open'::public.recruitment_status end,
 recruitment_manually_closed=not p_open,recruitment_opens_at=p_opens_at,recruitment_closes_at=p_closes_at,google_form_url=nullif(trim(p_form_url),''),updated_at=now()
 where id=p_club_id returning * into c;
 return c;
end; $$;
revoke all on function public.set_recruitment_window(uuid,boolean,timestamptz,timestamptz,text) from public;
grant execute on function public.set_recruitment_window(uuid,boolean,timestamptz,timestamptz,text) to authenticated;
revoke all on function public.is_platform_admin() from public; grant execute on function public.is_platform_admin() to authenticated;
revoke all on function public.manages_club(uuid) from public; grant execute on function public.manages_club(uuid) to anon,authenticated;

create function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.profiles(id,full_name,email,usn,department,academic_year)
 values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),new.email,
        nullif(new.raw_user_meta_data->>'usn',''),new.raw_user_meta_data->>'department',new.raw_user_meta_data->>'academic_year'); return new;
end; $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Called only by an authenticated manager of the club or a platform admin.
create function public.review_application(p_application_id uuid,p_status public.application_status,p_remarks text default null)
returns public.applications language plpgsql security definer set search_path=public as $$
declare a public.applications; begin
 select * into a from public.applications where id=p_application_id for update;
 if a.id is null then raise exception 'Application not found'; end if;
 if not public.manages_club(a.club_id) then raise exception 'Not authorized for this club'; end if;
 if p_status not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
 update public.applications set status=p_status,remarks=nullif(trim(p_remarks),''),reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now() where id=a.id returning * into a;
 if p_status='approved' then
   insert into public.memberships(user_id,club_id,role,status) values(a.user_id,a.club_id,'member','active')
   on conflict(user_id,club_id) do update set status='active';
 end if;
 insert into public.notifications(user_id,club_id,title,message,notification_type,target_url)
 values(a.user_id,a.club_id,'Application '||p_status,'Your club membership application was '||p_status||coalesce(': '||nullif(trim(p_remarks),''),'.'),'application_decision','/app');
 return a;
end; $$;
revoke all on function public.review_application(uuid,public.application_status,text) from public;
grant execute on function public.review_application(uuid,public.application_status,text) to authenticated;

-- Reconcile a Google Forms response to an existing CNCT account. The form response
-- stays in Google Forms; this only creates a manager-reviewed workflow record.
create function public.record_form_application(p_club_id uuid,p_email text,p_response_reference text default null)
returns public.applications language plpgsql security definer set search_path=public as $$
declare person public.profiles; a public.applications; begin
 if not public.manages_club(p_club_id) then raise exception 'Not authorized for this club'; end if;
 select * into person from public.profiles where lower(email)=lower(trim(p_email));
 if person.id is null then raise exception 'No CNCT account matches this email. Ask the applicant to create an account first.'; end if;
 if exists(select 1 from public.memberships where user_id=person.id and club_id=p_club_id and status='active') then raise exception 'This person is already a club member'; end if;
 insert into public.applications(user_id,club_id,source,response_reference)
 values(person.id,p_club_id,'manager_recorded',nullif(trim(p_response_reference),''))
 on conflict(user_id,club_id) do update set source='manager_recorded',response_reference=excluded.response_reference,status='pending',remarks=null,reviewed_by=null,reviewed_at=null,updated_at=now()
 returning * into a;
 return a;
end; $$;
revoke all on function public.record_form_application(uuid,text,text) from public;
grant execute on function public.record_form_application(uuid,text,text) to authenticated;

alter table public.profiles enable row level security;
alter table public.clubs enable row level security;
alter table public.club_manager_assignments enable row level security;
alter table public.applications enable row level security;
alter table public.memberships enable row level security;
alter table public.events enable row level security;
alter table public.notifications enable row level security;
alter table public.announcements enable row level security;

create policy "profiles read self or club manager" on public.profiles for select to authenticated using (id=auth.uid() or public.is_platform_admin() or exists(select 1 from public.memberships m join public.club_manager_assignments a on a.club_id=m.club_id where m.user_id=profiles.id and a.user_id=auth.uid()) or exists(select 1 from public.applications ap join public.club_manager_assignments a on a.club_id=ap.club_id where ap.user_id=profiles.id and a.user_id=auth.uid()));
create policy "profiles update self" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid() and platform_role='student');
create policy "public verified clubs" on public.clubs for select using ((verified and is_active) or public.manages_club(id));
create policy "admins manage clubs" on public.clubs for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy "manager assignment visibility" on public.club_manager_assignments for select to authenticated using (user_id=auth.uid() or public.manages_club(club_id));
create policy "admin assigns managers" on public.club_manager_assignments for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy "applications read own or club manager" on public.applications for select to authenticated using (user_id=auth.uid() or public.manages_club(club_id));
create policy "student apply during recruitment" on public.applications for insert to authenticated with check (user_id=auth.uid() and status='pending' and exists(select 1 from public.clubs c where c.id=club_id and c.verified and c.is_active and c.recruitment_status in ('open','scheduled') and not c.recruitment_manually_closed and (c.recruitment_opens_at is null or c.recruitment_opens_at<=now()) and (c.recruitment_closes_at is null or c.recruitment_closes_at>=now())) and not exists(select 1 from public.memberships m where m.club_id=applications.club_id and m.user_id=auth.uid()));
create policy "manager records application" on public.applications for insert to authenticated with check (public.manages_club(club_id) and status='pending');
create policy "memberships visible to member or manager" on public.memberships for select to authenticated using (user_id=auth.uid() or public.manages_club(club_id));
create policy "club manager reads events" on public.events for select to authenticated using (status='published' or public.manages_club(club_id));
create policy "public published or cancelled events" on public.events for select to anon,authenticated using (status in ('published','cancelled'));
create policy "manager manages events" on public.events for all to authenticated using (public.manages_club(club_id)) with check (public.manages_club(club_id) and created_by=auth.uid());
create policy "notification owner reads" on public.notifications for select to authenticated using (user_id=auth.uid());
create policy "notification owner updates read state" on public.notifications for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());
create policy "manager notifies club members" on public.notifications for insert to authenticated with check (public.manages_club(club_id) and exists(select 1 from public.memberships m where m.user_id=notifications.user_id and m.club_id=notifications.club_id));
create policy "announcements visible to members" on public.announcements for select to authenticated using (exists(select 1 from public.memberships m where m.user_id=auth.uid() and m.club_id=announcements.club_id and m.status='active') or public.manages_club(club_id));
create policy "manager manages announcements" on public.announcements for all to authenticated using (public.manages_club(club_id)) with check (public.manages_club(club_id) and created_by=auth.uid());

grant usage on schema public to anon, authenticated;
grant select on public.clubs,public.events to anon,authenticated;
grant select,insert,update on public.profiles,public.applications,public.memberships,public.notifications,public.announcements,public.events,public.club_manager_assignments,public.clubs to authenticated;

-- Admin bootstrap: first create an account using signup, then run this as the project owner
-- with that exact auth.users UUID, in the Supabase SQL editor:
-- update public.profiles set platform_role='admin' where id='YOUR_AUTH_USER_UUID';
