import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, type SupportRequestSummary } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import { clearIfUnchanged } from '../lib/drafts';

const SUBJECT_MAX = 120;
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 2000;
const STATUS: Record<SupportRequestSummary['status'], { label: string; tag: string }> = {
  open: { label: 'Waiting for support', tag: 'red' },
  answered: { label: 'Answered in Messages', tag: 'live' },
  closed: { label: 'Closed', tag: '' },
};

/** Help & Support contact form. It files a request that staff answer in the player's Messages. */
export function SupportContact() {
  const { toast, user, loading, navigate } = useApp();
  // The page translator leaves text boxes alone, so this hint is translated here.
  const { t } = useI18n();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [requests, setRequests] = useState<SupportRequestSummary[]>([]);
  const [requestsFailed, setRequestsFailed] = useState(false);
  const userId = user?.id;

  // Each load takes a turn; only the newest may change the list, so a slow first load cannot hide a new request.
  const loadTurn = useRef(0);
  const loadRequests = useCallback(async () => {
    if (!userId) return;
    const turn = ++loadTurn.current;
    try {
      const { requests: loaded } = await api.support.mine();
      if (turn !== loadTurn.current) return;
      setRequests(loaded);
      setRequestsFailed(false);
    } catch {
      if (turn === loadTurn.current) setRequestsFailed(true);
    }
  }, [userId]);
  useEffect(() => { void loadRequests(); }, [loadRequests]);

  const ready = subject.trim().length > 0 && message.trim().length >= MESSAGE_MIN && !sending;
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSending(true);
    try {
      const draftSubject = subject;
      const draftMessage = message;
      const { id } = await api.support.send(draftSubject.trim(), draftMessage.trim());
      toast({ kind: 'success', title: `Request #${id} sent`, body: 'Support will reply in your Messages.' });
      // Clear only what was sent: anything typed while it was sending stays.
      setSubject(clearIfUnchanged(draftSubject));
      setMessage(clearIfUnchanged(draftMessage));
      await loadRequests();
    } catch (error: unknown) {
      toast({ kind: 'error', title: 'Message not sent', body: error instanceof Error ? error.message : 'Try again in a moment.' });
    } finally {
      setSending(false);
    }
  };

  if (!user) {
    if (loading) return <p className="muted" role="status">Loading…</p>;
    return (
      <>
        <p className="muted">Sign in to send a message to support.</p>
        <button type="button" className="btn btn-red" onClick={() => navigate('/login?returnTo=support')}>Sign in</button>
        <p className="muted small">Can’t sign in? Email <a href="mailto:support@openplayers.live">support@openplayers.live</a>.</p>
      </>
    );
  }
  return (
    <>
      <form onSubmit={send} aria-label="Contact support">
        <div className="field">
          <label htmlFor="support-subject">Subject</label>
          <input id="support-subject" value={subject} maxLength={SUBJECT_MAX} required placeholder="How can we help?"
            onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="support-message">Message</label>
          <textarea id="support-message" rows={5} value={message} maxLength={MESSAGE_MAX} minLength={MESSAGE_MIN} required
            placeholder={t('Describe the issue…')} aria-describedby="support-message-hint" style={{ width: '100%', padding: 10 }}
            onChange={(e) => setMessage(e.target.value)} />
          <div id="support-message-hint" className="muted small">At least {MESSAGE_MIN} characters · {message.length}/{MESSAGE_MAX}</div>
        </div>
        <button type="submit" className="btn btn-red" disabled={!ready}>{sending ? 'Sending…' : 'Send message'}</button>
        <p className="muted small">Replies arrive in your <a href="#/my-page?tab=messages">Messages</a>.</p>
      </form>
      {requestsFailed && <p className="muted small" role="status">Your earlier requests could not be loaded. Refresh to try again.</p>}
      {requests.length > 0 && (
        <>
          <div className="panel-title" style={{ marginTop: 18 }}>Your requests</div>
          <ul className="support-requests" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {requests.map((r) => (
              <li key={r.id} className="between" style={{ gap: 8, padding: '6px 0' }}>
                <span style={{ overflowWrap: 'anywhere' }}>#{r.id} · {r.subject}</span>
                <span className={'tag ' + STATUS[r.status].tag}>{STATUS[r.status].label}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
