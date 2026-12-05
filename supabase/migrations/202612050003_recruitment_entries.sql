-- Update set_recruitment_window to:
-- 1. Support both docs.google.com/forms and forms.gle URLs when opening entries.
-- 2. Preserve an existing google_form_url when closing entries if p_form_url is omitted.
create or replace function public.set_recruitment_window(
  p_club_id uuid,
  p_open boolean,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_form_url text
)
returns public.clubs
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.clubs;
  v_url text;
begin
  if not public.manages_club(p_club_id) then
    raise exception 'Not authorized for this club';
  end if;

  if p_opens_at is not null and p_closes_at is not null and p_closes_at <= p_opens_at then
    raise exception 'Closing date must follow opening date';
  end if;

  v_url := nullif(trim(p_form_url), '');

  if p_open and (v_url is null or v_url !~* '^https://((docs\.)?google\.com/forms/|forms\.gle/)') then
    raise exception 'Enter a valid Google Forms URL';
  end if;

  update public.clubs
  set
    recruitment_status = case
      when not p_open then 'closed'::public.recruitment_status
      when p_opens_at is not null and p_opens_at > now() then 'scheduled'::public.recruitment_status
      else 'open'::public.recruitment_status
    end,
    recruitment_manually_closed = not p_open,
    recruitment_opens_at = p_opens_at,
    recruitment_closes_at = p_closes_at,
    google_form_url = case
      when p_open then v_url
      else coalesce(v_url, google_form_url)
    end,
    updated_at = now()
  where id = p_club_id
  returning * into c;

  return c;
end;
$$;
