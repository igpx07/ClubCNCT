-- Track server-side event publication email notifications to prevent duplicate blasts
-- and allow admins/club managers to inspect delivery status.
create table if not exists public.event_notification_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.events(id) on delete cascade,
  status text not null check (status in ('processing', 'sent', 'partial', 'failed', 'skipped')),
  recipient_count integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  error_message text,
  triggered_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists event_notification_logs_status_idx
  on public.event_notification_logs(status, created_at desc);

alter table public.event_notification_logs enable row level security;

create policy "managers and admins read event notification logs"
  on public.event_notification_logs
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.events e
      where e.id = event_notification_logs.event_id
        and public.manages_club(e.club_id)
    )
  );

grant select on public.event_notification_logs to authenticated;

-- Ensure recruitment RPC execute permissions remain intact.
revoke all on function public.set_recruitment_window(uuid, boolean, timestamptz, timestamptz, text) from public;
grant execute on function public.set_recruitment_window(uuid, boolean, timestamptz, timestamptz, text) to authenticated;
