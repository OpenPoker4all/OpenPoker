// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { appLocale } from '../../lib/appLocale';
import { adminCampaignsApi, type Campaign, type CampaignDraft, type CampaignPreview, type GoalKind } from '../../lib/campaigns-api';
import { useI18n } from '../../lib/i18n';
import { localDateTime } from '../../lib/localDateTime';
import { PROMO_ART } from '../../lib/promoArt';
import { useApp } from '../../lib/store';
import { CampaignCard } from '../campaigns/CampaignCard';
import { CampaignDetail } from '../campaigns/CampaignDetail';
import '../../pages/promo-detail.css';
import '../campaigns/campaigns.css';

const PREVIEW_WAIT_MS = 400;
const count = (value: number) => value.toLocaleString(appLocale());
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');
const GOALS: [GoalKind, string][] = [['hands', 'Play a number of hands'], ['wins', 'Win a number of hands'], ['tournaments', 'Play a number of tournaments'], ['join', 'Only join the promotion'], ['info', 'Nothing: this is an announcement']];
const AUDIENCES: [CampaignDraft['audience'], string][] = [['everyone', 'Everyone'], ['new', 'New players'], ['returning', 'Players who stopped playing'], ['active', 'Active players'], ['players', 'Listed players']];
const DAYS_LABEL: Partial<Record<CampaignDraft['audience'], string>> = { new: 'Account made within this many days before the start, or later', returning: 'No hand for this many days before the start', active: 'Played within this many days before the start' };
const fromLocal = (value: string) => (value ? new Date(value).toISOString() : null);

const Field = ({ label, hint, wide = false, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) => (
  <label className={`own-field${wide ? ' is-wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
);

/** The promotion as players will see it, from what is typed now. */
const asSeen = (draft: CampaignDraft): Campaign => ({
  id: 'preview', title: draft.title || '…', subtitle: draft.subtitle, details: draft.details, image: draft.image, link: draft.link, optIn: draft.opt_in || draft.goal_kind === 'join',
  goalKind: draft.goal_kind, goal: draft.goal_kind === 'join' ? 1 : draft.goal, reward: draft.reward, rewardKind: draft.reward_kind, perPlayer: draft.goal_kind === 'join' ? 1 : draft.per_player,
  endsAt: draft.ends_at ?? new Date().toISOString(), rewardsLeft: draft.reward > 0 ? Math.floor(draft.budget / draft.reward) : 0, mine: null,
});

function Reach({ draft }: { draft: CampaignDraft }) {
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  useEffect(() => {
    const turn = ++latest.current;
    const timer = window.setTimeout(async () => {
      try {
        const next = await adminCampaignsApi.preview({ ...draft, title: draft.title || '-' });
        if (turn === latest.current) { setPreview(next); setError(''); }
      } catch (e: unknown) { if (turn === latest.current) { setPreview(null); setError(errorText(e)); } }
    }, PREVIEW_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);
  if (error) return <p className="own-notice err" role="status">{error}</p>;
  if (!preview) return <p className="muted">Loading…</p>;
  const facts: [string, number][] = [['Players it reaches now', preview.players], ...(draft.goal_kind === 'info' ? [] : [['Rewards the budget pays', preview.rewards], ['Most it can cost with these players', preview.mostCost]] as [string, number][])];
  return (
    <>
      <dl className="campaign-results">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{count(value)}</dd></div>)}</dl>
      {draft.goal_kind !== 'info' && preview.players * Math.max(1, draft.per_player) > preview.rewards && <p className="muted small">There are fewer rewards than players could earn. The first to finish are paid, then it stops.</p>}
    </>
  );
}

type Props = { initial: CampaignDraft; isLive: boolean; onDirtyChange: (isDirty: boolean) => void; onClose: () => void };

/** One promotion: a draft can change completely, a running one only its texts, a larger budget and a later end. */
export function AdminCampaignEditor({ initial, isLive, onDirtyChange, onClose }: Props) {
  const { toast } = useApp();
  const { t } = useI18n();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [isBusy, setBusy] = useState(false);
  const [isShown, setShown] = useState(false);
  const isDirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useEffect(() => { onDirtyChange(isDirty); }, [isDirty, onDirtyChange]);
  const set = (change: Partial<CampaignDraft>) => setDraft((current) => ({ ...current, ...change }));
  const isInfo = draft.goal_kind === 'info', hasGoal = !isInfo && draft.goal_kind !== 'join';
  const number = (field: 'goal' | 'reward' | 'per_player' | 'budget' | 'audience_days', isFixed = isLive) => (
    <input className="admin-input" type="number" min={1} step={1} disabled={isFixed} value={draft[field] || ''} onChange={(e) => set({ [field]: Number(e.target.value) })} />
  );

  const save = async () => {
    // The part that can be refused goes first, so "Failed" never stands beside texts that players already see.
    if (isLive && (draft.budget !== saved.budget || draft.ends_at !== saved.ends_at)) {
      await adminCampaignsApi.extend(draft.id!, { ...(isInfo ? {} : { budget: draft.budget }), ends_at: draft.ends_at ?? undefined });
      setSaved({ ...saved, budget: draft.budget, ends_at: draft.ends_at });
    }
    const { id } = await adminCampaignsApi.save(draft);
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
  const start = async () => {
    const lines = [draft.title, ...(isInfo ? [] : [`${t('Budget promised to players')}: ${count(draft.budget)} ${draft.reward_kind}`])];
    if (!window.confirm(`${t('Start this promotion? Its rules cannot change afterwards.')}\n\n${lines.join('\n')}`)) return;
    if (await run('Promotion started', async () => adminCampaignsApi.start(await save()))) onClose();
  };
  const leave = () => { if (!isDirty || window.confirm(t('Leave without saving your changes?'))) onClose(); };

  return (
    <div className="campaign-editor">
      <div className="own-header">
        <h2 className="admin-title">{isLive ? 'Running promotion' : draft.id ? 'Promotion draft' : 'New promotion'}</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={leave}>Back to all promotions</button>
      </div>
      {isLive && <p className="own-notice ok">Players joined under these rules, so only the texts, a larger budget and a later end can change.</p>}
      <div className="campaign-editor-columns">
        <form onSubmit={(e) => { e.preventDefault(); void run('Promotion saved', save); }}>
          <fieldset><legend>What players read</legend>
            <Field label="Title" wide><input className="admin-input" maxLength={80} required value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <Field label="Short text on the card" wide><input className="admin-input" maxLength={160} value={draft.subtitle} onChange={(e) => set({ subtitle: e.target.value })} /></Field>
            <Field label="Details" wide><textarea className="admin-input" rows={4} maxLength={2000} value={draft.details} onChange={(e) => set({ details: e.target.value })} /></Field>
            <Field label="Picture"><select className="admin-select" value={draft.image} onChange={(e) => set({ image: e.target.value })}>
              <option value="">Chosen by the kind of promotion</option>
              {draft.image && !Object.values(PROMO_ART).includes(draft.image as never) && <option value={draft.image}>{draft.image}</option>}
              {Object.entries(PROMO_ART).map(([name, path]) => <option key={name} value={path}>{name}</option>)}
            </select></Field>
            <Field label="Page the button opens" hint="A page of this site, such as /tournaments"><input className="admin-input" maxLength={300} value={draft.link} onChange={(e) => set({ link: e.target.value })} /></Field>
          </fieldset>
          <fieldset><legend>Who it is for</legend>
            <Field label="Audience"><select className="admin-select" disabled={isLive} value={draft.audience} onChange={(e) => set({ audience: e.target.value as CampaignDraft['audience'], audience_days: draft.audience_days || 30 })}>{AUDIENCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            {DAYS_LABEL[draft.audience] && <Field label={DAYS_LABEL[draft.audience]!}>{number('audience_days')}</Field>}
            {draft.audience === 'players' && <Field label="Player IDs, separated by commas" wide><textarea className="admin-input" rows={2} disabled={isLive} value={draft.audience_players} onChange={(e) => set({ audience_players: e.target.value })} /></Field>}
            {hasGoal && <label className="admin-check is-wide"><input type="checkbox" disabled={isLive} checked={draft.opt_in} onChange={(e) => set({ opt_in: e.target.checked })} /> <span>Players must opt in before their hands count</span></label>}
            <p className="muted small is-wide">Administrators, staff and bots never take part.</p>
          </fieldset>
          <fieldset><legend>What they do and get</legend>
            <Field label="What a player does"><select className="admin-select" disabled={isLive} value={draft.goal_kind} onChange={(e) => set({ goal_kind: e.target.value as GoalKind, goal: draft.goal || 1, reward: draft.reward || 500, budget: draft.budget || 50_000, per_player: draft.per_player || 1 })}>{GOALS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            {hasGoal && <Field label="How many for one reward">{number('goal')}</Field>}
            {!isInfo && <>
              <Field label="Reward">{number('reward')}</Field>
              <Field label="Paid in"><select className="admin-select" disabled={isLive} value={draft.reward_kind} onChange={(e) => set({ reward_kind: e.target.value as CampaignDraft['reward_kind'] })}><option value="PLAY">Play chips</option><option value="TICKET">Tickets</option><option value="GEM">Gems</option></select></Field>
              {hasGoal && <Field label="Most rewards for one player">{number('per_player')}</Field>}
              <Field label="Budget: it never pays more than this">{number('budget', false)}</Field>
            </>}
          </fieldset>
          <fieldset><legend>When</legend>
            <Field label="Start (local time)" hint="Leave empty to start at once"><input className="admin-input" type="datetime-local" disabled={isLive} value={draft.starts_at ? localDateTime(draft.starts_at) : ''} onChange={(e) => set({ starts_at: fromLocal(e.target.value) })} /></Field>
            <Field label="End (local time)"><input className="admin-input" type="datetime-local" value={draft.ends_at ? localDateTime(draft.ends_at) : ''} onChange={(e) => set({ ends_at: fromLocal(e.target.value) })} /></Field>
          </fieldset>
          <div className="own-actions">
            <button type="submit" className={`btn btn-sm ${isLive ? 'btn-gold' : 'btn-ghost'}`} disabled={isBusy || !isDirty}>{isLive ? 'Save changes' : 'Save draft'}</button>
            {!isLive && <button type="button" className="btn btn-gold btn-sm" disabled={isBusy || !draft.title.trim() || !draft.ends_at} onClick={() => void start()}>Start promotion</button>}
            {!isLive && !draft.ends_at && <small className="muted">Choose when it ends</small>}
          </div>
        </form>
        <aside aria-label="Preview">
          <h3>Preview</h3>
          <div className="campaign-preview-card"><CampaignCard campaign={asSeen(draft)} onOpen={() => setShown(true)} /></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShown(true)}>Open as a player sees it</button>
          {!isLive && <Reach draft={draft} />}
        </aside>
      </div>
      {isShown && <CampaignDetail campaign={asSeen(draft)} isSignedIn onClose={() => setShown(false)} onJoin={() => setShown(false)} onSignIn={() => setShown(false)} onLink={() => setShown(false)} />}
    </div>
  );
}
