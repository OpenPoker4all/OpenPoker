// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { adminMessagesApi, type MessageDraft, type SentMessage } from '../../lib/admin-insight-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import { audienceName } from '../../lib/audiences';
import { useI18n } from '../../lib/i18n';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { AdminMessageEditor } from './AdminMessageEditor';
import { LoadState } from './LoadState';
import '../../admin-control.css';

const REFRESH_MS = 10_000;
const SOON_MS = 60_000;
const isMoving = ({ status, send_at }: SentMessage) => status === 'sending' || (status === 'scheduled' && Date.parse(send_at ?? '') < Date.now() + SOON_MS);
const STATUS: Record<SentMessage['status'], [string, string]> = { draft: ['Draft', ''], scheduled: ['Scheduled', 'warn'], sending: ['Being sent', 'warn'], sent: ['Sent', 'ok'], stopped: ['Stopped', 'err'] };
const NEW: MessageDraft = { title: '', texts: { en: '' }, audience: 'everyone', audience_days: 0, audience_players: '' };
const draftOf = ({ id, title, texts, audience, audience_days, audience_players }: SentMessage): MessageDraft => ({ id, title, texts, audience, audience_days, audience_players });
const count = (value: number) => value.toLocaleString(appLocale());

/** Admin console "Messages": one text to many players, each in their language, now or later, with how many read it. */
export function AdminMessages({ onDirtyChange }: { onDirtyChange: (isDirty: boolean) => void }) {
  const { toast } = useApp();
  const { t } = useI18n();
  const { data, error, reload } = useLoaded(adminMessagesApi.list);
  const [editing, setEditing] = useState<MessageDraft | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isWaiting = data?.messages.some(({ status }) => status === 'sending' || status === 'scheduled') ?? false;
  useEffect(() => {
    if (!isWaiting) return undefined;
    const timer = window.setInterval(() => { if (!document.hidden && data?.messages.some(isMoving)) void reload(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isWaiting, data, reload]);

  const act = async (question: string, name: string, title: string, work: () => Promise<unknown>) => {
    if (!window.confirm(`${t(question)}\n\n${name}`)) return;
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); } catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); }
    await reload(); setBusy(false);
  };
  if (editing) return <AdminMessageEditor initial={editing} onDirtyChange={onDirtyChange} onClose={() => { setEditing(null); onDirtyChange(false); void reload(); }} />;
  return (
    <>
      <div className="own-header">
        <div><h2 className="admin-title">Messages</h2><p className="own-sub">Write once, and each player gets it in their Messages, in the language they use. An earlier message can be copied and sent again.</p></div>
        <button type="button" className="btn btn-gold btn-sm" onClick={() => setEditing(NEW)}>New message</button>
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data?.messages.length === 0 && <p className="muted">No message yet. Write the first one.</p>}
      <ul className="control-facts">
        {data?.messages.map((message) => {
          const [name, tone] = STATUS[message.status];
          return (
            <li key={message.id} className="staff-person">
              <div>
                <p><b translate="no">{message.title}</b> <span className={`own-badge ${tone}`}>{name}</span></p>
                <p className="message-text" translate="no">{message.texts.en}</p>
                <p className="muted small"><span>{audienceName(message.audience)}</span> · <span>Languages</span>: <span translate="no">{Object.keys(message.texts).join(', ')}</span>
                  {message.status === 'scheduled' && <> · <span>Goes out</span> {fmtLocalDate(message.send_at)}</>}{message.finished_at && <> · {fmtLocalDate(message.finished_at)}</>}</p>
                {!['draft', 'scheduled'].includes(message.status) && <p className="small"><span>Delivered</span>: <b>{count(message.delivered)}</b> · <span>Read</span>: <b>{count(message.read)}</b>{message.delivered > 0 && ` (${Math.round((message.read / message.delivered) * 100)}%)`}</p>}
              </div>
              <div className="own-actions">
                {message.status === 'draft' && <button type="button" className="btn btn-gold btn-sm" onClick={() => setEditing(draftOf(message))}>Edit and send</button>}
                {message.status === 'scheduled' && <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => void act('Take this message back? It becomes a draft again.', message.title, 'Message is a draft again', () => adminMessagesApi.stop(message.id))}>Take back</button>}
                {message.status === 'sending' && <button type="button" className="btn btn-red btn-sm" disabled={isBusy} onClick={() => void act('Stop sending? Players who already got it keep it.', message.title, 'Message stopped', () => adminMessagesApi.stop(message.id))}>Stop now</button>}
                {message.status !== 'draft' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...draftOf(message), id: undefined })}>Copy</button>}
                {message.status === 'draft' && <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => void act('Delete this draft?', message.title, 'Draft deleted', () => adminMessagesApi.remove(message.id))}>Delete</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
