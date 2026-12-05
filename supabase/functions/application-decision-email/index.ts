import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const token = req.headers.get('Authorization');
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  const auth = createClient(url, anon, { global: { headers: { Authorization: token } } });
  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (authError || !user) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  const { application_id, decision } = await req.json();
  if (!application_id || !['approved', 'rejected'].includes(decision)) return Response.json({ error: 'Invalid request' }, { status: 400, headers: cors });
  const admin = createClient(url, service);
  const { data: app, error } = await admin.from('applications').select('id,status,user_id,club_id,profiles(email,full_name),clubs(name)').eq('id', application_id).single();
  if (error || !app || app.status !== decision) return Response.json({ error: 'Decision not found' }, { status: 404, headers: cors });
  const { data: manager } = await admin.from('club_manager_assignments').select('id').eq('user_id', user.id).eq('club_id', app.club_id).maybeSingle();
  const { data: profile } = await admin.from('profiles').select('platform_role').eq('id', user.id).single();
  if (!manager && profile?.platform_role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403, headers: cors });
  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('EMAIL_FROM');
  if (!key || !from) return Response.json({ error: 'Email is not configured; the in-app notification was delivered.' }, { status: 503, headers: cors });
  const applicant = Array.isArray(app.profiles) ? app.profiles[0] : app.profiles;
  const club = Array.isArray(app.clubs) ? app.clubs[0] : app.clubs;
  if (!applicant?.email) return Response.json({ error: 'Applicant email is unavailable.' }, { status: 422, headers: cors });
  const approved = decision === 'approved';
  const subject = `${club?.name || 'Your club'} application ${approved ? 'approved' : 'update'}`;
  const html = `<p>Hi ${escapeHtml(applicant.full_name || 'there')},</p><p>Your application to <strong>${escapeHtml(club?.name || 'the club')}</strong> has been ${approved ? 'approved' : 'reviewed'}.</p>${approved ? '<p>You are now a member. Sign in to Club CNCT to see your membership.</p>' : '<p>Thank you for your interest. You can check Club CNCT for future opportunities.</p>'}<p>— Club CNCT</p>`;
  const sent = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [applicant.email], subject, html }) });
  if (!sent.ok) return Response.json({ error: 'The decision was saved, but email delivery failed.' }, { status: 502, headers: cors });
  return Response.json({ sent: true }, { headers: cors });
});

function escapeHtml(s: string) { return s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!)); }
