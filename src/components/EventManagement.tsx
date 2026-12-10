import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowRight,
  CalendarDays,
  Copy,
  Download,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { supabase } from '../lib/supabase';
import { eventStatus, safeHttpUrl } from '../lib/data';
import type { Club, Event, EventNotificationLog } from '../types';

type EventManagementProps = {
  clubs: Club[];
  defaultClubId?: string;
  session: Session;
  isAdmin?: boolean;
  onToast: (msg: string) => void;
  onEventsChanged?: () => void;
};

type EventFormState = {
  title: string;
  club_id: string;
  category: string;
  status: 'draft' | 'published' | 'cancelled';
  starts_at: string;
  ends_at: string;
  venue: string;
  description: string;
  poster_url: string;
  registration_url: string;
  registration_opens_at: string;
  registration_closes_at: string;
  capacity: string;
  eligibility: string;
  coordinator: string;
  contact_email: string;
};

const CATEGORIES = [
  'Workshop',
  'Seminar',
  'Hackathon',
  'Competition',
  'Cultural',
  'Meetup',
  'Other',
];

function toLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const offsetMs = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

function emptyForm(clubId: string): EventFormState {
  return {
    title: '',
    club_id: clubId,
    category: 'Workshop',
    status: 'published',
    starts_at: '',
    ends_at: '',
    venue: '',
    description: '',
    poster_url: '',
    registration_url: '',
    registration_opens_at: '',
    registration_closes_at: '',
    capacity: '',
    eligibility: '',
    coordinator: '',
    contact_email: '',
  };
}

function formFromEvent(ev: Event): EventFormState {
  return {
    title: ev.title,
    club_id: ev.club_id,
    category: ev.category || 'Workshop',
    status: (ev.status as 'draft' | 'published' | 'cancelled') || 'published',
    starts_at: toLocalInputValue(ev.starts_at),
    ends_at: toLocalInputValue(ev.ends_at),
    venue: ev.venue,
    description: ev.description || '',
    poster_url: ev.poster_url || '',
    registration_url: ev.registration_url || '',
    registration_opens_at: toLocalInputValue(ev.registration_opens_at),
    registration_closes_at: toLocalInputValue(ev.registration_closes_at),
    capacity: ev.capacity ? String(ev.capacity) : '',
    eligibility: ev.eligibility || '',
    coordinator: ev.coordinator || '',
    contact_email: ev.contact_email || '',
  };
}

function statusTone(ev: Event): string {
  const s = eventStatus(ev);
  if (s === 'Cancelled') return 'danger';
  if (s === 'Draft') return 'warning';
  if (s === 'Registration open' || s === 'Ongoing') return 'success';
  return 'neutral';
}

function logBadge(log?: EventNotificationLog): { label: string; tone: string } | null {
  if (!log) return null;
  if (log.status === 'sent') return { label: `Emails sent (${log.sent_count})`, tone: 'success' };
  if (log.status === 'partial') {
    return { label: `Partial emails (${log.sent_count}/${log.recipient_count})`, tone: 'warning' };
  }
  if (log.status === 'failed') return { label: 'Email failed', tone: 'danger' };
  if (log.status === 'processing') return { label: 'Sending emails…', tone: 'neutral' };
  return { label: 'No student recipients', tone: 'neutral' };
}

export function EventManagementSection({
  clubs,
  defaultClubId,
  session,
  isAdmin = false,
  onToast,
  onEventsChanged,
}: EventManagementProps) {
  const [events, setEvents] = useState<Event[]>([]);
  const [logs, setLogs] = useState<Record<string, EventNotificationLog>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qr, setQr] = useState<Record<string, string>>({});

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Event | null>(null);
  const [form, setForm] = useState<EventFormState>(() =>
    emptyForm(defaultClubId || clubs[0]?.id || '')
  );
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Event | null>(null);
  const [deleting, setDeleting] = useState(false);

  const clubKey = clubs.map((c) => c.id).join(',');

  async function fetchLogs(eventIds: string[]) {
    if (!supabase || eventIds.length === 0) {
      setLogs({});
      return;
    }
    const { data, error: logErr } = await supabase
      .from('event_notification_logs')
      .select('*')
      .in('event_id', eventIds);
    if (!logErr && data) {
      const map: Record<string, EventNotificationLog> = {};
      for (const item of data as EventNotificationLog[]) {
        map[item.event_id] = item;
      }
      setLogs(map);
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase) {
        setLoading(false);
        return;
      }
      if (!isAdmin && clubs.length === 0) {
        setEvents([]);
        setLogs({});
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      let query = supabase
        .from('events')
        .select('*,clubs(name,slug,logo_url)')
        .order('starts_at', { ascending: true });
      if (!isAdmin) {
        query = query.in(
          'club_id',
          clubs.map((c) => c.id)
        );
      }
      const { data, error: fetchErr } = await query;
      if (!active) return;
      if (fetchErr) {
        setError(fetchErr.message);
        setEvents([]);
      } else {
        const rows = (data as Event[]) || [];
        setEvents(rows);
        await fetchLogs(rows.map((r) => r.id));
      }
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [isAdmin, clubKey]);

  useEffect(() => {
    let active = true;
    async function buildQrs() {
      const next: Record<string, string> = {};
      for (const ev of events) {
        if (ev.status === 'published') {
          const url = `${location.origin}/events/${ev.id}`;
          next[ev.id] = await QRCode.toDataURL(url, {
            width: 240,
            margin: 2,
            color: { dark: '#202943', light: '#ffffff' },
          });
        }
      }
      if (active) setQr(next);
    }
    buildQrs();
    return () => {
      active = false;
    };
  }, [events]);

  async function triggerPublishedEmail(eventId: string, baseMessage: string) {
    if (!supabase) return;
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('event-published-email', {
        body: { event_id: eventId },
      });
      await fetchLogs(events.map((e) => e.id).includes(eventId) ? events.map((e) => e.id) : [...events.map((e) => e.id), eventId]);
      if (fnErr || !data?.ok) {
        const reason = data?.error || fnErr?.message || 'Email provider not configured.';
        onToast(`${baseMessage} Email notifications not sent: ${reason}`);
        return;
      }
      if (data.already_sent) {
        onToast(baseMessage);
        return;
      }
      if (data.status === 'skipped') {
        onToast(`${baseMessage} No registered student email recipients found.`);
        return;
      }
      onToast(`${baseMessage} Sent email alert to ${data.sent_count} student${data.sent_count === 1 ? '' : 's'}.`);
    } catch {
      onToast(`${baseMessage} Email notifications could not be sent.`);
    }
  }

  function openCreate() {
    setEditing(null);
    setForm(emptyForm(defaultClubId || clubs[0]?.id || ''));
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(ev: Event) {
    setEditing(ev);
    setForm(formFromEvent(ev));
    setFormError('');
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setModalOpen(false);
    setEditing(null);
    setFormError('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setFormError('');

    if (!form.club_id) {
      setFormError('Please select a club.');
      return;
    }
    if (!clubs.some((c) => c.id === form.club_id)) {
      setFormError('You are not authorized to manage events for the selected club.');
      return;
    }
    const startMs = Date.parse(form.starts_at);
    const endMs = Date.parse(form.ends_at);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      setFormError('End date and time must be after start date and time.');
      return;
    }
    if (form.registration_opens_at && form.registration_closes_at) {
      const regOpen = Date.parse(form.registration_opens_at);
      const regClose = Date.parse(form.registration_closes_at);
      if (!Number.isNaN(regOpen) && !Number.isNaN(regClose) && regClose <= regOpen) {
        setFormError('Registration closing time must follow opening time.');
        return;
      }
    }

    const regUrlTrimmed = form.registration_url.trim();
    const safeRegUrl = regUrlTrimmed ? safeHttpUrl(regUrlTrimmed) : null;
    if (regUrlTrimmed && !safeRegUrl) {
      setFormError('Enter a valid registration URL starting with https:// or http://.');
      return;
    }

    const posterTrimmed = form.poster_url.trim();
    const safePosterUrl = posterTrimmed ? safeHttpUrl(posterTrimmed) : null;
    if (posterTrimmed && !safePosterUrl) {
      setFormError('Enter a valid event image URL starting with https:// or http://.');
      return;
    }

    const payload = {
      club_id: form.club_id,
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      status: form.status,
      starts_at: new Date(form.starts_at).toISOString(),
      ends_at: new Date(form.ends_at).toISOString(),
      venue: form.venue.trim(),
      poster_url: safePosterUrl,
      registration_url: safeRegUrl,
      registration_opens_at: form.registration_opens_at
        ? new Date(form.registration_opens_at).toISOString()
        : null,
      registration_closes_at: form.registration_closes_at
        ? new Date(form.registration_closes_at).toISOString()
        : null,
      capacity: form.capacity ? Number(form.capacity) : null,
      eligibility: form.eligibility.trim() || null,
      coordinator: form.coordinator.trim() || null,
      contact_email: form.contact_email.trim() || null,
    };

    setSaving(true);
    try {
      if (editing) {
        const wasPublished = editing.status === 'published';
        const { data, error: updateErr } = await supabase
          .from('events')
          .update({ ...payload, updated_at: new Date().toISOString() })
          .eq('id', editing.id)
          .select('*,clubs(name,slug,logo_url)')
          .single();
        if (updateErr) throw updateErr;
        const updated = data as Event;
        const nextEvents = events
          .map((x) => (x.id === updated.id ? updated : x))
          .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
        setEvents(nextEvents);
        setModalOpen(false);
        setEditing(null);
        onEventsChanged?.();

        if (!wasPublished && updated.status === 'published') {
          await triggerPublishedEmail(updated.id, 'Event published.');
        } else {
          onToast('Event updated.');
        }
      } else {
        const { data, error: insertErr } = await supabase
          .from('events')
          .insert({ ...payload, created_by: session.user.id })
          .select('*,clubs(name,slug,logo_url)')
          .single();
        if (insertErr) throw insertErr;
        const created = data as Event;
        if (created.status === 'published') {
          const { data: roster } = await supabase
            .from('memberships')
            .select('user_id')
            .eq('club_id', created.club_id)
            .eq('status', 'active');
          if (roster?.length) {
            await supabase.from('notifications').insert(
              roster.map((x) => ({
                user_id: x.user_id,
                club_id: created.club_id,
                title: 'New club event',
                message: created.title,
                target_url: `/events/${created.id}`,
                notification_type: 'event',
              }))
            );
          }
        }
        const nextEvents = [...events, created].sort(
          (a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)
        );
        setEvents(nextEvents);
        setModalOpen(false);
        setEditing(null);
        onEventsChanged?.();

        if (created.status === 'published') {
          await triggerPublishedEmail(created.id, 'Event published.');
        } else {
          onToast('Draft event saved.');
        }
      }
    } catch (err: any) {
      setFormError(err.message || 'Could not save event.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRetryEmail(ev: Event) {
    if (retryingId) return;
    setRetryingId(ev.id);
    try {
      await triggerPublishedEmail(ev.id, 'Email retry completed.');
    } finally {
      setRetryingId(null);
    }
  }

  async function confirmDelete() {
    if (!supabase || !deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      const { error: delErr } = await supabase.from('events').delete().eq('id', deleteTarget.id);
      if (delErr) throw delErr;
      setEvents((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      onToast(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
      onEventsChanged?.();
    } catch (err: any) {
      setError(err.message || 'Could not delete event.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="dash-panel manage-events-panel">
      <div className="panel-head">
        <div>
          <div className="section-kicker">
            {isAdmin ? 'PLATFORM EVENTS' : 'CLUB EVENTS'}
          </div>
          <h2>
            Manage Events <span className="count-chip">{events.length}</span>
          </h2>
        </div>
        <button
          type="button"
          className="button button-dark button-small"
          onClick={openCreate}
          disabled={!clubs.length}
        >
          <Plus size={14} /> Create Event
        </button>
      </div>

      {error && <div className="form-error">{error}</div>}

      {loading ? (
        <p className="panel-help">Loading events…</p>
      ) : events.length === 0 ? (
        <div className="empty-state">
          <span>
            <Sparkles size={18} />
          </span>
          <b>No events yet</b>
          <p>
            {isAdmin
              ? 'Create an event for any club in the directory.'
              : 'Create an event for one of your assigned clubs.'}
          </p>
        </div>
      ) : (
        <div className="manage-events-list">
          {events.map((ev) => {
            const clubName =
              ev.clubs?.name || clubs.find((c) => c.id === ev.club_id)?.name || 'Club';
            const statusLabel = eventStatus(ev);
            const log = logs[ev.id];
            const mailBadge = ev.status === 'published' ? logBadge(log) : null;
            return (
              <div className="manage-event-row" key={ev.id}>
                <div className="manage-event-main">
                  <div className="manage-event-top">
                    <b>{ev.title}</b>
                    <span className={'pill ' + statusTone(ev)}>
                      <i />
                      {statusLabel}
                    </span>
                    {mailBadge && (
                      <span
                        className={'pill ' + mailBadge.tone}
                        title={log?.error_message || undefined}
                      >
                        <Mail size={10} />
                        {mailBadge.label}
                      </span>
                    )}
                  </div>
                  <div className="manage-event-meta">
                    <span>{clubName}</span>
                    <span>
                      <CalendarDays size={12} /> {new Date(ev.starts_at).toLocaleString()} –{' '}
                      {new Date(ev.ends_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span>
                      <MapPin size={12} /> {ev.venue}
                    </span>
                  </div>
                </div>
                <div className="manage-event-actions">
                  {ev.status === 'published' && (!log || log.status === 'failed' || log.status === 'partial') && (
                    <button
                      type="button"
                      className="button button-outline button-small"
                      onClick={() => handleRetryEmail(ev)}
                      disabled={retryingId === ev.id}
                      title={log?.error_message || 'Send student email notification'}
                    >
                      <RefreshCw size={13} />{' '}
                      {retryingId === ev.id ? 'Sending…' : log ? 'Retry email' : 'Send email'}
                    </button>
                  )}
                  {ev.status === 'published' && qr[ev.id] && (
                    <>
                      <a
                        className="button button-outline button-small"
                        href={qr[ev.id]}
                        download={`club-cnct-event-${ev.id}.png`}
                        title="Download event QR code"
                      >
                        <Download size={13} /> QR
                      </a>
                      <button
                        type="button"
                        className="button button-outline button-small"
                        onClick={() =>
                          navigator.clipboard
                            .writeText(`${location.origin}/events/${ev.id}`)
                            .then(() => onToast('Event link copied.'))
                        }
                        title="Copy public event link"
                      >
                        <Copy size={13} /> Link
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="button button-outline button-small"
                    onClick={() => openEdit(ev)}
                  >
                    <Pencil size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    className="button button-danger-outline button-small"
                    onClick={() => setDeleteTarget(ev)}
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="section-kicker">
                  {editing ? 'UPDATE EVENT' : 'NEW EVENT'}
                </div>
                <h2 id="event-modal-title">
                  {editing ? 'Edit event' : 'Create event'}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={closeModal}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form className="admin-form" onSubmit={handleSubmit}>
              <label>
                Event title
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Intro to Robotics Workshop"
                />
              </label>

              <div className="form-row">
                <label>
                  Club
                  <select
                    required
                    value={form.club_id}
                    onChange={(e) => setForm({ ...form, club_id: e.target.value })}
                  >
                    <option value="">Select club</option>
                    {clubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Category
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="form-row">
                <label>
                  Start date &amp; time
                  <input
                    required
                    type="datetime-local"
                    value={form.starts_at}
                    onChange={(e) => setForm({ ...form, starts_at: e.target.value })}
                  />
                </label>

                <label>
                  End date &amp; time
                  <input
                    required
                    type="datetime-local"
                    value={form.ends_at}
                    onChange={(e) => setForm({ ...form, ends_at: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Venue
                  <input
                    required
                    value={form.venue}
                    onChange={(e) => setForm({ ...form, venue: e.target.value })}
                    placeholder="e.g. Auditorium, Academic Block"
                  />
                </label>

                <label>
                  Status
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        status: e.target.value as 'draft' | 'published' | 'cancelled',
                      })
                    }
                  >
                    <option value="published">Published (notifies students)</option>
                    <option value="draft">Draft (no notifications)</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
              </div>

              <label>
                Description
                <textarea
                  required
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="What is this event about?"
                />
              </label>

              <div className="form-row">
                <label>
                  Registration link
                  <input
                    type="url"
                    value={form.registration_url}
                    onChange={(e) =>
                      setForm({ ...form, registration_url: e.target.value })
                    }
                    placeholder="https://..."
                  />
                </label>

                <label>
                  Event image URL
                  <input
                    type="url"
                    value={form.poster_url}
                    onChange={(e) => setForm({ ...form, poster_url: e.target.value })}
                    placeholder="https://..."
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Registration opens
                  <input
                    type="datetime-local"
                    value={form.registration_opens_at}
                    onChange={(e) =>
                      setForm({ ...form, registration_opens_at: e.target.value })
                    }
                  />
                </label>

                <label>
                  Registration closes
                  <input
                    type="datetime-local"
                    value={form.registration_closes_at}
                    onChange={(e) =>
                      setForm({ ...form, registration_closes_at: e.target.value })
                    }
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Participant capacity
                  <input
                    type="number"
                    min="1"
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                  />
                </label>

                <label>
                  Eligibility
                  <input
                    value={form.eligibility}
                    onChange={(e) => setForm({ ...form, eligibility: e.target.value })}
                    placeholder="e.g. Open to all BMSCE students"
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Coordinator
                  <input
                    value={form.coordinator}
                    onChange={(e) => setForm({ ...form, coordinator: e.target.value })}
                  />
                </label>

                <label>
                  Contact email
                  <input
                    type="email"
                    value={form.contact_email}
                    onChange={(e) =>
                      setForm({ ...form, contact_email: e.target.value })
                    }
                  />
                </label>
              </div>

              {formError && <div className="form-error">{formError}</div>}

              <div className="modal-actions">
                <button
                  type="button"
                  className="button button-outline"
                  onClick={closeModal}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="button button-dark"
                  disabled={saving}
                >
                  {saving
                    ? 'Saving…'
                    : editing
                    ? 'Save changes'
                    : 'Create event'}{' '}
                  <ArrowRight size={14} />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="modal-backdrop"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="modal-card modal-card-small"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-event-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="section-kicker">CONFIRM DELETION</div>
                <h2 id="delete-event-title">Delete event?</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => !deleting && setDeleteTarget(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <p className="confirm-body">
              Are you sure you want to permanently delete{' '}
              <b>{deleteTarget.title}</b>? This action cannot be undone.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button button-outline"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? 'Deleting…' : 'Delete event'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
