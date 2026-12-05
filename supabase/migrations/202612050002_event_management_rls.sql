-- Enable DELETE on events for authenticated users; RLS policies enforce who can delete.
grant delete on public.events to authenticated;

-- Replace the combined "manager manages events" policy with explicit per-command policies
-- so admins and assigned club managers can insert, update, and delete events within their scope
-- without failing update checks when the editor is not the original created_by user.
drop policy if exists "manager manages events" on public.events;

create policy "manager or admin inserts events"
  on public.events
  for insert
  to authenticated
  with check (public.manages_club(club_id) and created_by = auth.uid());

create policy "manager or admin updates events"
  on public.events
  for update
  to authenticated
  using (public.manages_club(club_id))
  with check (public.manages_club(club_id));

create policy "manager or admin deletes events"
  on public.events
  for delete
  to authenticated
  using (public.manages_club(club_id));
