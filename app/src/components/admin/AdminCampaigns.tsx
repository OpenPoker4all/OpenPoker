// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import { adminCampaignsApi, goalFact, rewardFact, type AdminCampaign, type CampaignDraft, type CampaignList } from '../../lib/campaigns-api';
import { useI18n } from '../../lib/i18n';
import { useApp } from '../../lib/store';
import { FactText } from '../campaigns/CampaignCard';
import { AdminCampaignEditor } from './AdminCampaignEditor';
import '../../admin-campaigns.css';

const REFRESH_MS = 30_000;
const AUDIENCE: Record<AdminCampaign['audience'], string> = { everyone: 'Everyone', new: 'New players', returning: 'Players who stopped playing', active: 'Active players', players: 'Listed players' };
const REASONS: Record<string, string> = { budget: 'The budget was used up', date: 'It reached its end', stopped: 'Stopped by an administrator' };
const count = (value: number) => value.toLocaleString(appLocale());
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');
export const newDraft = (): CampaignDraft => ({
  title: '', subtitle: '', details: '', image: '', link: '', sort: 0, audience: 'everyone', audience_days: 30, audience_players: '', opt_in: true,
  goal_kind: 'hands', goal: 50, reward: 500, reward_kind: 'PLAY', per_player: 1, budget: 50_000, starts_at: null, ends_at: null,
});
const draftOf = (campaign: AdminCampaign): CampaignDraft => {
  const { id, title, subtitle, details, image, link, sort, audience, audience_days, audience_players, opt_in, goal_kind, goal, reward, reward_kind, per_player, budget, starts_at, ends_at } = campaign;
  return { id, title, subtitle, details, image, link, sort, audience, audience_days, audience_players, opt_in: Boolean(opt_in), goal_kind, goal, reward, reward_kind, per_player, budget, starts_at, ends_at };
};
/** The same campaign as a new draft: a copy never starts on dates that have passed. */
const copyOf = (campaign: AdminCampaign): CampaignDraft => ({ ...draftOf(campaign), id: undefined, starts_at: null, ends_at: null });

function Status({ campaign, now }: { campaign: AdminCampaign; now: string }) {
  if (campaign.status === 'draft') return <span className="own-badge">Draft</span>;
  if (campaign.status === 'ended') return <span className="own-badge">Ended</span>;
  return campaign.starts_at! > now ? <span className="own-badge warn">Scheduled</span> : <span className="own-badge ok">Running</span>;
}

/** What it did and what that cost, in the campaign's own unit. */
function Results({ campaign }: { campaign: AdminCampaign }) {
  const { results: r } = campaign;
  if (!r) return null;
  const facts: [string, string][] = [['Joined', count(r.joined)], ['Played', count(r.played)], ['Rewarded players', count(r.rewarded)], ['Returned players', count(r.returned)],
    ...(campaign.goal_kind === 'info' ? [] : [['Cost per returned player', r.returned ? count(Math.round(r.cost / r.returned)) : '—'] as [string, string]])];
  return (
    <>
      {campaign.budget > 0 && (
        <div className="campaign-budget">
          <div className="campaign-budget-bar" role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={campaign.budget} aria-valuenow={r.cost}><i style={{ transform: `scaleX(${r.cost / campaign.budget})` }} /></div>
          <p><span>Budget used</span>: <b>{count(r.cost)}</b> / {count(campaign.budget)}</p>
        </div>
      )}
      <dl className="campaign-results">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </>
  );
}

type Props = { onHistory: (id: string, title: string) => void; onDirtyChange: (isDirty: boolean) => void };

/** Admin console "Promotions": every campaign, what it did, and the buttons its state allows. */
export function AdminCampaigns({ onHistory, onDirtyChange }: Props) {
  const { toast } = useApp();
  const { t } = useI18n();
  const [list, setList] = useState<CampaignList | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ draft: CampaignDraft; isLive: boolean } | null>(null);
  const [isBusy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await adminCampaignsApi.list();
      if (turn === latest.current) { setList(next); setError(''); }
    } catch (e: unknown) { if (turn === latest.current) setError(errorText(e)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const act = async (title: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); } catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); }
    await load();
    setBusy(false);
  };
  const ask = (question: string, title: string) => window.confirm(`${t(question)}\n\n${title}`);
  const close = () => { setEditing(null); onDirtyChange(false); void load(); };

  if (editing) return <AdminCampaignEditor initial={editing.draft} isLive={editing.isLive} onDirtyChange={onDirtyChange} onClose={close} />;
  return (
    <>
      <div className="own-header">
        <div>
          <h2 className="admin-title">Promotions</h2>
          <p className="own-sub">A promotion starts, stays within its budget, stops and reports by itself. Players see it on their Promotions page.</p>
          {list && <p className="own-sub"><span>Promised today by all administrators</span>: {count(list.limits.issuedTodayChips)} / {count(list.limits.dailyChips)}</p>}
        </div>
        <button type="button" className="btn btn-gold btn-sm" onClick={() => setEditing({ draft: newDraft(), isLive: false })}>New promotion</button>
      </div>
      {error && <p className="own-notice err" role="alert"><span>The promotions could not be loaded.</span> <span>{error}</span> <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button></p>}
      {!list && !error && <p className="muted">Loading…</p>}
      {list?.campaigns.length === 0 && <p className="muted">No promotion yet. Make the first one.</p>}
      <div className="campaign-list">
        {list?.campaigns.map((campaign) => {
          const { id, title, status } = campaign;
          return (
            <article key={id} className="own-card" aria-label={title}>
              <header><h3 translate="no">{title}</h3><Status campaign={campaign} now={list.now} />{status === 'ended' && !campaign.seen_at && <span className="own-badge warn">New results</span>}</header>
              <p className="campaign-about">
                <span>{AUDIENCE[campaign.audience]}</span>
                {campaign.goal_kind === 'info' ? <span>Announcement only</span> : <><span><FactText fact={goalFact(campaign.goal_kind, campaign.goal)} /></span><span><FactText fact={rewardFact(campaign.reward_kind, campaign.reward)} /></span></>}
              </p>
              <p className="campaign-when">
                {campaign.starts_at && <><span>From</span> {fmtLocalDate(campaign.starts_at)} </>}{campaign.ends_at && <><span>{campaign.starts_at ? 'until' : 'Ends'}</span> {fmtLocalDate(campaign.ended_at ?? campaign.ends_at)}</>}
                {campaign.ended_reason && <> · <span>{REASONS[campaign.ended_reason]}</span></>}
              </p>
              <Results campaign={campaign} />
              <div className="own-actions">
                {status !== 'ended' && <button type="button" className="btn btn-gold btn-sm" onClick={() => setEditing({ draft: draftOf(campaign), isLive: status === 'live' })}>{status === 'draft' ? 'Edit and start' : 'Edit'}</button>}
                {status === 'live' && <button type="button" className="btn btn-red btn-sm" disabled={isBusy} onClick={() => { if (ask('Stop this promotion now? Players keep what they were paid; it cannot be started again.', title)) void act('Promotion stopped', () => adminCampaignsApi.stop(id)); }}>Stop now</button>}
                {status === 'ended' && !campaign.seen_at && <button type="button" className="btn btn-gold btn-sm" disabled={isBusy} onClick={() => void act('Results marked as read', () => adminCampaignsApi.seen(id))}>Mark results as read</button>}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ draft: copyOf(campaign), isLive: false })}>Copy</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onHistory(id, title)}>History</button>
                {status === 'draft' && <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => { if (ask('Delete this draft?', title)) void act('Draft deleted', () => adminCampaignsApi.remove(id)); }}>Delete</button>}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
