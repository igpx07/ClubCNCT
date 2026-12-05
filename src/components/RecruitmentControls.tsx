import { useEffect, useState } from 'react';
import { ArrowRight, ExternalLink, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { recruitmentStatus } from '../lib/data';
import type { Club } from '../types';

export type EntryStateLabel = 'Not Started' | 'Entries Open' | 'Entries Closed';

export function getEntryState(club: Club): {
  label: EntryStateLabel;
  tone: 'neutral' | 'success' | 'danger';
} {
  const status = recruitmentStatus(club);
  if (status === 'open') return { label: 'Entries Open', tone: 'success' };
  if (club.recruitment_manually_closed || (club.recruitment_closes_at && Date.parse(club.recruitment_closes_at) < Date.now())) {
    return { label: 'Entries Closed', tone: 'danger' };
  }
  return { label: 'Not Started', tone: 'neutral' };
}

function isValidGoogleFormUrl(url: string): boolean {
  return /^https:\/\/((docs\.)?google\.com\/forms\/|forms\.gle\/)/i.test(url.trim());
}

function toLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const offsetMs = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

type RecruitmentControlsProps = {
  club: Club;
  onUpdated: (updated: Club) => void;
  onToast: (msg: string) => void;
};

export function RecruitmentControls({
  club,
  onUpdated,
  onToast,
}: RecruitmentControlsProps) {
  const [closesAt, setClosesAt] = useState(() =>
    toLocalInputValue(club.recruitment_closes_at)
  );
  const [formUrl, setFormUrl] = useState(() => club.google_form_url || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);

  useEffect(() => {
    setClosesAt(toLocalInputValue(club.recruitment_closes_at));
    setFormUrl(club.google_form_url || '');
    setError('');
    setConfirmEnd(false);
  }, [club.id, club.recruitment_closes_at, club.google_form_url]);

  const entryState = getEntryState(club);
  const isOpen = entryState.label === 'Entries Open';

  async function handleStartEntries(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !supabase) return;
    setError('');

    const targetUrl = formUrl.trim() || club.google_form_url?.trim() || '';
    if (!targetUrl) {
      const msg = 'Add a Google Form URL for this club before starting entries.';
      setError(msg);
      onToast(msg);
      return;
    }
    if (!isValidGoogleFormUrl(targetUrl)) {
      const msg =
        'Enter a valid Google Forms URL (https://docs.google.com/forms/... or https://forms.gle/...).';
      setError(msg);
      onToast(msg);
      return;
    }

    setBusy(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('set_recruitment_window', {
        p_club_id: club.id,
        p_open: true,
        p_opens_at: null,
        p_closes_at: closesAt ? new Date(closesAt).toISOString() : null,
        p_form_url: targetUrl,
      });
      if (rpcErr) throw rpcErr;

      const updated = data as Club;
      onUpdated(updated);

      const urlToOpen = updated.google_form_url || targetUrl;
      const win = window.open(urlToOpen, '_blank', 'noopener,noreferrer');
      if (win) {
        onToast(`Entries open for ${club.name}. Google Form opened in a new tab.`);
      } else {
        onToast(
          `Entries open for ${club.name}. Allow pop-ups to open the Google Form automatically.`
        );
      }
    } catch (err: any) {
      const msg = err.message || 'Could not start entries.';
      setError(msg);
      onToast(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmEndEntries() {
    if (busy || !supabase) return;
    setError('');
    setBusy(true);
    try {
      const preservedUrl = formUrl.trim() || club.google_form_url || null;
      const { data, error: rpcErr } = await supabase.rpc('set_recruitment_window', {
        p_club_id: club.id,
        p_open: false,
        p_opens_at: null,
        p_closes_at: closesAt ? new Date(closesAt).toISOString() : null,
        p_form_url: preservedUrl,
      });
      if (rpcErr) throw rpcErr;

      onUpdated(data as Club);
      setConfirmEnd(false);
      onToast(`Entries closed for ${club.name} on Club CNCT.`);
    } catch (err: any) {
      const msg = err.message || 'Could not end entries.';
      setError(msg);
      setConfirmEnd(false);
      onToast(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="panel-head">
        <div>
          <div className="section-kicker">MEMBERSHIP WINDOW</div>
          <h2>Recruitment</h2>
        </div>
        <span className={'pill ' + entryState.tone}>
          <i />
          {entryState.label}
        </span>
      </div>
      <p className="panel-help">
        Configure this club’s Google Form link and control whether students can
        access entries on Club CNCT.
      </p>

      <form className="admin-form" onSubmit={handleStartEntries}>
        <label>
          Google Form URL
          <input
            type="url"
            placeholder="https://docs.google.com/forms/…"
            value={formUrl}
            onChange={(e) => setFormUrl(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          Closes (optional)
          <input
            type="datetime-local"
            value={closesAt}
            onChange={(e) => setClosesAt(e.target.value)}
            disabled={busy}
          />
        </label>

        {error && <div className="form-error">{error}</div>}

        <div className="manager-actions">
          <button
            className="button button-dark"
            type="submit"
            disabled={busy}
          >
            {busy ? 'Updating…' : 'Start entries'} <ArrowRight size={14} />
          </button>
          <button
            className="button button-danger-outline"
            type="button"
            disabled={busy || entryState.label === 'Entries Closed'}
            onClick={() => setConfirmEnd(true)}
          >
            End entries
          </button>
          {isOpen && club.google_form_url && (
            <a
              className="button button-outline"
              href={club.google_form_url}
              target="_blank"
              rel="noreferrer"
            >
              Open form <ExternalLink size={14} />
            </a>
          )}
        </div>
      </form>

      {confirmEnd && (
        <div
          className="modal-backdrop"
          onClick={() => !busy && setConfirmEnd(false)}
        >
          <div
            className="modal-card modal-card-small"
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-entries-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="section-kicker">CONFIRM CLOSURE</div>
                <h2 id="end-entries-title">End entries for {club.name}?</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => !busy && setConfirmEnd(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <p className="confirm-body">
              Students will no longer see or be able to open the application
              form through Club CNCT. Note: This closes entries on Club CNCT
              only; close responses directly in Google Forms if needed.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button button-outline"
                onClick={() => setConfirmEnd(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={handleConfirmEndEntries}
                disabled={busy}
              >
                {busy ? 'Closing…' : 'End entries'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
