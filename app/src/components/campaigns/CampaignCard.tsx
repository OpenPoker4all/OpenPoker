// SPDX-License-Identifier: AGPL-3.0-only
import type { SyntheticEvent } from 'react';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { campaignArt, goalFact, rewardFact, type Campaign, type Fact } from '../../lib/campaigns-api';

const FALLBACK_ART = '/assets/chrome/promo.png';
export const showFallbackArt = (e: SyntheticEvent<HTMLImageElement>) => { if (!e.currentTarget.src.endsWith(FALLBACK_ART)) e.currentTarget.src = FALLBACK_ART; };

/** The label is its own text, so the page translator finds it. */
export const FactText = ({ fact: { label, value } }: { fact: Fact }) => <><span>{label}</span>{value !== null && <>: {value}</>}</>;

export const progressPercent = ({ mine, goal, goalKind, perPlayer }: Pick<Campaign, 'mine' | 'goal' | 'goalKind' | 'perPlayer'>) =>
  (!mine ? 0 : goalKind === 'join' || mine.rewards >= perPlayer ? 100 : Math.min(100, Math.round((mine.progress / goal) * 100)));

/** One running promotion: what to do, what it pays and until when. */
export function CampaignCard({ campaign, className = '', onOpen }: { campaign: Campaign; className?: string; onOpen: () => void }) {
  const { title, subtitle, goalKind, goal, reward, rewardKind, endsAt, mine } = campaign;
  return (
    <button type="button" className={`promo-card campaign-card${className}`} onClick={onOpen}>
      <img src={campaignArt(campaign)} alt="" onError={showFallbackArt} />
      <span className="overlay">
        {goalKind !== 'info' && <span className="tag gtd"><FactText fact={rewardFact(rewardKind, reward)} /></span>}
        <strong className="campaign-title">{title}</strong>
        <span className="campaign-line">{subtitle || (goalKind !== 'info' && <FactText fact={goalFact(goalKind, goal)} />)}</span>
        <span className="campaign-ends"><span>Ends</span> <time dateTime={endsAt}>{fmtLocalDate(endsAt)}</time></span>
        {mine && goalKind !== 'info' && <span className="campaign-meter" aria-hidden="true"><i style={{ transform: `scaleX(${progressPercent(campaign) / 100})` }} /></span>}
        <span className="promo-cta" aria-hidden="true">{mine ? 'Opted in' : 'Details'}</span>
      </span>
    </button>
  );
}
