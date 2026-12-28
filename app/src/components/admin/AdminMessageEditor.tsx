// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useEffect, useState } from 'react';
import { adminMessagesApi, type MessageDraft } from '../../lib/admin-insight-api';
import { appLocale } from '../../lib/appLocale';
import { AUDIENCES, DAYS_LABEL, audienceName } from '../../lib/audiences';
import type { Audience } from '../../lib/campaigns-api';
import { useI18n } from '../../lib/i18n';
import { localDateTime } from '../../lib/localDateTime';
import { useApp } from '../../lib/store';
import { errorText } from '../../lib/useLoaded';

const MAX_TEXT = 500;
const PREVIEW_WAIT_MS = 400;
const DEFAULT_DAYS = 30;

/** How many players the chosen audience holds now; null while it is counted. */
function useReach(draft: MessageDraft) {
  const { audience, audience_days, audience_players } = draft;
  const [reach, setReach] = useState<{ players: number | null; error: string }>({ players: null, error: '' });
  useEffect(() => {
    let isCurrent = true;
    setReach({ players: null, error: '' });
    const timer = window.setTimeout(async () => {
      try { const { players } = await adminMessagesApi.preview({ title: '-', texts: {}, audience, audience_days, audience_players }); if (isCurrent) setReach({ players, error: '' }); }
      catch (e: unknown) { if (isCurrent) setReach({ players: null, error: errorText(e) }); }
    }, PREVIEW_WAIT_MS);
    return () => { isCurrent = false; window.clearTimeout(timer); };
  }, [audience, audience_days, audience_players]);
  return reach;
}

type Props = { initial: MessageDraft; onDirtyChange: (isDirty: boolean) => void; onClose: () => void };

export function AdminMessageEditor({ initial, onDirtyChange, onClose }: Props) {
  const { toast } = useApp();
  const { t, languages } = useI18n();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [sendAt, setSendAt] = useState('');
  const [isBusy, setBusy] = useState(false);
  const reach = useReach(draft);
  const isDirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useEffect(() => { onDirtyChange(isDirty); }, [isDirty, onDirtyChange]);
  const set = (change: Partial<MessageDraft>) => setDraft((current) => ({ ...current, ...change }));
  const setText = (code: string, text: string) => setDraft((current) => ({ ...current, texts: { ...current.texts, [code]: text } }));
  const used = languages.filter(({ code }) => code in draft.texts);
  const unused = languages.filter(({ code }) => !(code in draft.texts));

  const save = async () => {
    const { id } = await adminMessagesApi.save(draft);
    const next = { ...draft, id };
    setSaved(next); setDraft(next);
    return id;
  };
  const run = async (title: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); return true; }
    catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); return false; }
    finally { setBusy(false); }
  };
  const send = async () => {
    const when = sendAt ? new Date(sendAt) : null;
    const lines = [draft.title, `${t(audienceName(draft.audience))}: ${(reach.players ?? 0).toLocaleString(appLocale())}`, ...(when ? [when.toLocaleString(appLocale())] : [])];
    if (!window.confirm(`${t(when ? 'Schedule this message?' : 'Send this message now? What players got cannot be taken back.')}\n\n${lines.join('\n')}`)) return;
    if (await run(when ? 'Message scheduled' : 'Message on its way', async () => adminMessagesApi.send(await save(), when?.toISOString() ?? null))) onClose();
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void run('Draft saved', save); };
  const isReady = Boolean(draft.title.trim() && draft.texts.en?.trim());

  return (
    <>
      <div className="own-header">
        <h2 className="admin-title">{draft.id ? 'Message draft' : 'New message'}</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (!isDirty || window.confirm(t('Leave without saving your changes?'))) onClose(); }}>Back to all messages</button>
      </div>
      <form className="control-form message-form" onSubmit={submit}>
        <label className="own-field"><span>Name, for you only</span><input maxLength={80} required value={draft.title} onChange={(e) => set({ title: e.target.value })} /></label>
        {used.map(({ code, label }) => {
          const text = draft.texts[code] ?? '';
          return (
            <div key={code} className="message-language">
              <label className="own-field"><span translate="no">{label}</span><textarea rows={3} maxLength={MAX_TEXT} required={code === 'en'} dir={code === 'ar' ? 'rtl' : undefined} lang={code} value={text} onChange={(e) => setText(code, e.target.value)} /></label>
              <p className="muted small">{text.length} / {MAX_TEXT}{code === 'en' ? <> · <span>Players without a text in their language get this one.</span></> : <> · <button type="button" className="ma-text-button" onClick={() => setDraft((current) => ({ ...current, texts: Object.fromEntries(Object.entries(current.texts).filter(([key]) => key !== code)) }))}>Remove</button></>}</p>
            </div>
          );
        })}
        {unused.length > 0 && <label className="own-field message-add"><span>Add a language</span><select value="" onChange={(e) => { if (e.target.value) setText(e.target.value, ''); }}><option value="">Choose…</option>{unused.map(({ code, label }) => <option key={code} value={code} translate="no">{label}</option>)}</select></label>}
        <div className="own-form-grid">
          <label className="own-field"><span>Who gets it</span><select value={draft.audience} onChange={(e) => set({ audience: e.target.value as Audience, audience_days: draft.audience_days || DEFAULT_DAYS })}>{AUDIENCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {DAYS_LABEL[draft.audience] && <label className="own-field"><span>{DAYS_LABEL[draft.audience]}</span><input type="number" min={1} max={365} value={draft.audience_days || ''} onChange={(e) => set({ audience_days: Number(e.target.value) })} /></label>}
          <label className="own-field"><span>Send at (local time). Empty: now</span><input type="datetime-local" min={localDateTime(Date.now())} value={sendAt} onChange={(e) => setSendAt(e.target.value)} /></label>
        </div>
        {draft.audience === 'players' && <label className="own-field"><span>Player IDs, separated by commas</span><textarea rows={2} value={draft.audience_players} onChange={(e) => set({ audience_players: e.target.value })} /></label>}
        <p role="status">{reach.error ? <span className="own-notice err">{reach.error}</span> : reach.players === null ? <span className="muted">Counting…</span> : <><span>Players it reaches now</span>: <b>{reach.players.toLocaleString(appLocale())}</b></>}</p>
        <p className="muted small">Administrators, staff, guests and bots never get it. Answers arrive in your own Messages.</p>
        <div className="own-actions">
          <button type="submit" className="btn btn-ghost btn-sm" disabled={isBusy || !isDirty || !isReady}>Save draft</button>
          <button type="button" className="btn btn-gold btn-sm" disabled={isBusy || !isReady || !reach.players} onClick={() => void send()}>{sendAt ? 'Schedule' : 'Send now'}</button>
        </div>
      </form>
    </>
  );
}
