import { useCallback, useEffect, useRef, useState } from 'react';
import { adminOwnerApi, fmtLocalDate, type AdminSupportRequest } from '../lib/admin-owner-api';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';
import { withQueuePage } from '../lib/supportQueue';

const REPLY_MAX = 400;
/** How long a player may wait for an answer. */
const ANSWER_WITHIN_HOURS = 24;
const HOUR_MS = 3_600_000;
const timeOf = (value: string) => Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
const waitedHours = (request: AdminSupportRequest) => Math.floor(((request.answered_at ? timeOf(request.answered_at) : Date.now()) - timeOf(request.created_at)) / HOUR_MS);

/** A key for one reply, so a retry after a lost answer is not sent twice. */
const newReplyKey = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const STATUS_LABEL: Record<AdminSupportRequest['status'], string> = { open: 'Open', answered: 'Answered', closed: 'Closed' };
const STATUS_TAG: Record<AdminSupportRequest['status'], string> = { open: 'red', answered: 'live', closed: '' };

type SupportCountHooks = {
  /** Takes the count's turn when a load starts, shared with the console's own dashboard load. */
  claimCountTurn?: () => number;
  /** Hears the number still waiting, with the turn taken when that load started. */
  onOpenCount?: (count: number, turn: number) => void;
};

/** Admin console "Support requests": what players sent from Help & Support, answered as a direct message. */
export function AdminSupportRequests({ claimCountTurn, onOpenCount }: SupportCountHooks = {}) {
  const { toast } = useApp();
  const countHooks = useRef<SupportCountHooks>({ claimCountTurn, onOpenCount });
  useEffect(() => { countHooks.current = { claimCountTurn, onOpenCount }; }, [claimCountTurn, onOpenCount]);
  const [requests, setRequests] = useState<AdminSupportRequest[] | null>(null);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  // The draft each key was made for: a retry of the same text reuses the key.
  const replyKeys = useRef<Record<number, { text: string; key: string }>>({});

  // Each load takes a turn; only the newest load may change the list or the count.
  // A load reads as many pages as the reader has opened, so a refresh keeps them.
  const loadTurn = useRef(0);
  const pagesShown = useRef(1);
  const load = useCallback(async () => {
    const turn = ++loadTurn.current;
    const countTurn = countHooks.current.claimCountTurn?.();
    setLoading(true);
    try {
      let loaded: AdminSupportRequest[] = [];
      let after: string | null = null;
      let waiting = 0;
      for (let page = 0; page < pagesShown.current; page += 1) {
        const result = await adminOwnerApi.supportRequests(after ?? undefined);
        loaded = withQueuePage(loaded, result.requests);
        waiting = result.openCount;
        after = result.nextAfter;
        if (after === null) break;
      }
      if (turn !== loadTurn.current) return;
      setRequests(loaded);
      setNextAfter(after);
      setOpenCount(waiting);
      setLoadFailed(false);
      if (countTurn !== undefined) countHooks.current.onOpenCount?.(waiting, countTurn);
    } catch (e: unknown) {
      if (turn !== loadTurn.current) return;
      // Keep whatever was shown: an unknown queue is not an empty one.
      toast(actionFailedToast('Load support requests', e));
      setLoadFailed(true);
    } finally {
      if (turn === loadTurn.current) setLoading(false);
    }
  }, [toast]);
  const showMore = () => { pagesShown.current += 1; void load(); };

  useEffect(() => { void load(); }, [load]);
  // Leaving the pane drops any load still on its way, so it cannot report afterwards.
  useEffect(() => () => { loadTurn.current += 1; }, []);

  const run = async (id: number, label: string, work: () => Promise<unknown>) => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      await work();
      toast({ kind: 'success', title: label });
      await load();
    } catch (e: unknown) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusyId(null);
    }
  };

  const sendReply = (request: AdminSupportRequest) => run(request.id, 'Reply sent to ' + (request.nick || 'the player'), async () => {
    const sent = drafts[request.id] || '';
    const earlier = replyKeys.current[request.id];
    const key = earlier && earlier.text === sent ? earlier.key : newReplyKey();
    replyKeys.current = { ...replyKeys.current, [request.id]: { text: sent, key } };
    await adminOwnerApi.supportReply(request.id, sent, key);
    const { [request.id]: _used, ...unusedKeys } = replyKeys.current;
    replyKeys.current = unusedKeys;
    // Clear the draft only if it is still what was sent: an edit made while sending stays.
    setDrafts((all) => {
      if ((all[request.id] || '') !== sent) return all;
      const { [request.id]: _sent, ...rest } = all;
      return rest;
    });
  });

  // The full count from the server, which covers requests on pages not opened yet.
  const summary = openCount === null
    ? (loadFailed ? 'The queue could not be loaded. Use Refresh to try again. ' : 'Loading… ')
    : `${loadFailed ? 'The last refresh failed, so this is the list from before. ' : ''}${openCount ? `${openCount} waiting for an answer. ` : 'Nothing is waiting. '}`;
  return (
    <>
      <div className="between">
        <h2 className="admin-title" style={{ margin: 0 }}>Support requests</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Refresh</button>
      </div>
      <p className="muted small">
        {summary}
        <span>Hours to answer in</span>: {ANSWER_WITHIN_HOURS}. <span>Later ones are shown in red.</span>
        A reply goes to the player as a direct message and appears in their Messages.
      </p>
      {requests?.length === 0 && <div className="admin-card"><div className="empty-state">No support requests yet.</div></div>}
      {requests?.map((request) => {
        const draft = drafts[request.id] || '';
        // One action runs at a time, so every button waits while any request is being sent.
        const busy = busyId !== null;
        return (
          <article key={request.id} className="admin-card" aria-labelledby={`support-${request.id}-subject`}>
            <div className="between">
              <strong id={`support-${request.id}-subject`}>#{request.id} · {request.subject}</strong>
              <span className={'tag ' + STATUS_TAG[request.status]}>{STATUS_LABEL[request.status]}</span>
            </div>
            <p className="muted small">
              From <b>{request.nick || 'a deleted account'}</b> · {fmtLocalDate(request.created_at)}
              {request.answered_at && <> · answered {fmtLocalDate(request.answered_at)}</>}
              {request.status !== 'closed' && <> · <span className={waitedHours(request) >= ANSWER_WITHIN_HOURS ? 'support-late' : ''}><span>{request.answered_at ? 'Hours until answered' : 'Hours waiting'}</span>: {waitedHours(request)}</span></>}
              {request.closed_at && <> · closed {fmtLocalDate(request.closed_at)}{request.closed_by ? ` by ${request.closed_by}` : ''}</>}
            </p>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{request.body}</p>
            {request.status !== 'closed' && (
              <div className="field">
                <label htmlFor={`support-${request.id}-reply`}>Reply to {request.nick || 'the player'}</label>
                <textarea id={`support-${request.id}-reply`} rows={3} maxLength={REPLY_MAX} value={draft} style={{ width: '100%', padding: 10 }}
                  onChange={(e) => { const value = e.target.value; setDrafts((all) => ({ ...all, [request.id]: value })); }} />
                <div className="row" style={{ gap: 6, marginTop: 6 }}>
                  <button type="button" className="btn btn-gold btn-sm" disabled={busy || !draft.trim() || !request.nick} onClick={() => void sendReply(request)}>Send reply</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(request.id, `Request #${request.id} closed`, () => adminOwnerApi.supportClose(request.id))}>Close request</button>
                  <span className="muted small">{draft.length}/{REPLY_MAX}</span>
                </div>
              </div>
            )}
          </article>
        );
      })}
      {nextAfter !== null && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={showMore}>
          {loading ? 'Loading…' : 'Show more requests'}
        </button>
      )}
    </>
  );
}
