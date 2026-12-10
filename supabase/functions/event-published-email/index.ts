import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BATCH_SIZE = 100;
const PAGE_SIZE = 500;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: cors });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) {
    return Response.json(
      { ok: false, error: 'Supabase environment variables are missing.' },
      { status: 500, headers: cors }
    );
  }

  const token = req.headers.get('Authorization');
  if (!token) {
    return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  const auth = createClient(url, anon, { global: { headers: { Authorization: token } } });
  const {
    data: { user },
    error: authError,
  } = await auth.auth.getUser();
  if (authError || !user) {
    return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  let body: { event_id?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400, headers: cors });
  }

  const eventId = body?.event_id;
  if (!eventId || typeof eventId !== 'string') {
    return Response.json({ ok: false, error: 'Missing event_id' }, { status: 400, headers: cors });
  }

  const admin = createClient(url, service);

  const { data: ev, error: evErr } = await admin
    .from('events')
    .select('*, clubs(name)')
    .eq('id', eventId)
    .single();

  if (evErr || !ev) {
    return Response.json({ ok: false, error: 'Event not found' }, { status: 404, headers: cors });
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('platform_role')
    .eq('id', user.id)
    .single();
  const { data: manager } = await admin
    .from('club_manager_assignments')
    .select('id')
    .eq('user_id', user.id)
    .eq('club_id', ev.club_id)
    .maybeSingle();

  if (profile?.platform_role !== 'admin' && !manager) {
    return Response.json({ ok: false, error: 'Forbidden' }, { status: 403, headers: cors });
  }

  if (ev.status !== 'published') {
    return Response.json(
      { ok: false, error: 'Notifications are only sent for published events.' },
      { status: 400, headers: cors }
    );
  }

  // Deduplication check: prevent duplicate email blasts for the same published event.
  const { data: existingLog } = await admin
    .from('event_notification_logs')
    .select('id, status, sent_count')
    .eq('event_id', eventId)
    .maybeSingle();

  if (existingLog?.status === 'sent' || existingLog?.status === 'processing') {
    return Response.json(
      {
        ok: true,
        already_sent: true,
        status: existingLog.status,
        sent_count: existingLog.sent_count,
      },
      { headers: cors }
    );
  }

  await admin.from('event_notification_logs').upsert(
    {
      event_id: eventId,
      status: 'processing',
      error_message: null,
      triggered_by: user.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'event_id' }
  );

  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('EMAIL_FROM');
  if (!key || !from) {
    const errMsg =
      'Email provider is not configured (missing RESEND_API_KEY or EMAIL_FROM secret).';
    await admin
      .from('event_notification_logs')
      .update({
        status: 'failed',
        error_message: errMsg,
        updated_at: new Date().toISOString(),
      })
      .eq('event_id', eventId);

    return Response.json(
      { ok: false, configured: false, error: errMsg },
      { status: 503, headers: cors }
    );
  }

  // Fetch all registered student accounts in pages to handle larger student databases.
  const recipients: Array<{ email: string; name: string }> = [];
  const seen = new Set<string>();
  let fromIdx = 0;

  while (true) {
    const { data: rows, error: listErr } = await admin
      .from('profiles')
      .select('email, full_name')
      .eq('platform_role', 'student')
      .order('created_at', { ascending: true })
      .range(fromIdx, fromIdx + PAGE_SIZE - 1);

    if (listErr) {
      await admin
        .from('event_notification_logs')
        .update({
          status: 'failed',
          error_message: `Failed to fetch students: ${listErr.message}`,
          updated_at: new Date().toISOString(),
        })
        .eq('event_id', eventId);
      return Response.json(
        { ok: false, error: 'Failed to load student recipients.' },
        { status: 500, headers: cors }
      );
    }

    if (!rows || rows.length === 0) break;

    for (const row of rows) {
      const email = (row.email || '').trim().toLowerCase();
      if (!email || !EMAIL_RE.test(email) || seen.has(email)) continue;
      seen.add(email);
      recipients.push({
        email,
        name: (row.full_name || '').trim() || 'Student',
      });
    }

    if (rows.length < PAGE_SIZE) break;
    fromIdx += PAGE_SIZE;
  }

  if (recipients.length === 0) {
    await admin
      .from('event_notification_logs')
      .update({
        status: 'skipped',
        recipient_count: 0,
        sent_count: 0,
        failed_count: 0,
        error_message: 'No registered student email addresses found.',
        updated_at: new Date().toISOString(),
      })
      .eq('event_id', eventId);
    return Response.json(
      { ok: true, status: 'skipped', recipient_count: 0, sent_count: 0 },
      { headers: cors }
    );
  }

  const clubObj = Array.isArray(ev.clubs) ? ev.clubs[0] : ev.clubs;
  const clubName = clubObj?.name || 'BMSCE Club';
  const startDate = new Date(ev.starts_at);
  const endDate = new Date(ev.ends_at);
  const eventDate = Number.isNaN(startDate.getTime())
    ? ev.starts_at
    : startDate.toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
  const startTime = Number.isNaN(startDate.getTime())
    ? ''
    : startDate.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      });
  const endTime = Number.isNaN(endDate.getTime())
    ? ''
    : endDate.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      });
  const eventTime = startTime && endTime ? `${startTime} – ${endTime} IST` : startTime || 'TBA';
  const regUrl = safeHttpUrl(ev.registration_url);
  const subject = `New Event Alert — ${ev.title}`;

  let sentCount = 0;
  let failedCount = 0;
  let lastError: string | null = null;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const chunk = recipients.slice(i, i + BATCH_SIZE);
    const payload = chunk.map((r) => {
      const htmlReg = regUrl
        ? `<p>Register here:<br/><a href="${escapeHtml(regUrl)}">Register Now — ${escapeHtml(regUrl)}</a></p>`
        : '';
      const textReg = regUrl ? `\nRegister here:\nRegister Now — ${regUrl}\n` : '';

      const html = `
        <p>Hello ${escapeHtml(r.name)},</p>
        <p>A new event has been organized by <strong>${escapeHtml(clubName)}</strong>!</p>
        <p><strong>Event Details:</strong></p>
        <ul>
          <li><strong>Event Name:</strong> ${escapeHtml(ev.title)}</li>
          <li><strong>Organized By:</strong> ${escapeHtml(clubName)}</li>
          <li><strong>Date:</strong> ${escapeHtml(eventDate)}</li>
          <li><strong>Time:</strong> ${escapeHtml(eventTime)}</li>
          <li><strong>Venue:</strong> ${escapeHtml(ev.venue || 'BMSCE')}</li>
          <li><strong>Description:</strong> ${escapeHtml(ev.description || '')}</li>
        </ul>
        ${htmlReg}
        <p>Don't miss this opportunity!</p>
        <p>Regards,<br/>Club CNCT Team</p>
      `.trim();

      const text = [
        `Hello ${r.name},`,
        '',
        `A new event has been organized by ${clubName}!`,
        '',
        'Event Details:',
        `- Event Name: ${ev.title}`,
        `- Organized By: ${clubName}`,
        `- Date: ${eventDate}`,
        `- Time: ${eventTime}`,
        `- Venue: ${ev.venue || 'BMSCE'}`,
        `- Description: ${ev.description || ''}`,
        textReg,
        "Don't miss this opportunity!",
        '',
        'Regards,',
        'Club CNCT Team',
      ].join('\n');

      return { from, to: [r.email], subject, html, text };
    });

    try {
      const resp = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const errBody = await resp.text();
        console.error('Resend batch send failed:', resp.status, errBody);
        failedCount += chunk.length;
        lastError = `Provider error (${resp.status})`;
      } else {
        sentCount += chunk.length;
      }
    } catch (err) {
      console.error('Resend batch request error:', err);
      failedCount += chunk.length;
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  const finalStatus =
    failedCount === 0 ? 'sent' : sentCount > 0 ? 'partial' : 'failed';

  await admin
    .from('event_notification_logs')
    .update({
      status: finalStatus,
      recipient_count: recipients.length,
      sent_count: sentCount,
      failed_count: failedCount,
      error_message: lastError,
      updated_at: new Date().toISOString(),
    })
    .eq('event_id', eventId);

  const ok = finalStatus === 'sent' || finalStatus === 'partial';
  return Response.json(
    {
      ok,
      status: finalStatus,
      recipient_count: recipients.length,
      sent_count: sentCount,
      failed_count: failedCount,
      error: lastError,
    },
    { status: ok ? 200 : 502, headers: cors }
  );
});

function safeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)
  );
}
