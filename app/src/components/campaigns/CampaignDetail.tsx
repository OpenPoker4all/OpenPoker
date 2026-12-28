// SPDX-License-Identifier: AGPL-3.0-only
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { campaignArt, goalFact, rewardFact, type Campaign } from '../../lib/campaigns-api';
import { appLocale } from '../../lib/appLocale';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { FactText, progressPercent, showFallbackArt } from './CampaignCard';

const count = (value: number) => value.toLocaleString(appLocale());

function Progress({ campaign }: { campaign: Campaign }) {
  const { mine, goal, goalKind, perPlayer } = campaign;
  if (!mine) return null;
  const isDone = goalKind === 'join' ? mine.rewards > 0 : mine.rewards >= perPlayer;
  if (isDone) return <p className="campaign-state is-done" role="status">You have received every reward of this promotion.</p>;
  if (goalKind === 'join') return null;
  return (
    <div className="campaign-state">
      <p>You are in. Your progress counts automatically.</p>
      <div className="campaign-meter" role="progressbar" aria-label="Your progress" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(mine.progress, goal)}><i style={{ transform: `scaleX(${progressPercent(campaign) / 100})` }} /></div>
      <p className="campaign-count" translate="no">{count(Math.min(mine.progress, goal))} / {count(goal)}</p>
    </div>
  );
}

type Props = { campaign: Campaign; isSignedIn: boolean; isBusy?: boolean; onClose: () => void; onJoin: () => void; onSignIn: () => void; onLink: (path: string) => void };

/** A promotion's rules as they are applied, the player's own progress, and the one thing to do next. */
export function CampaignDetail({ campaign, isSignedIn, isBusy = false, onClose, onJoin, onSignIn, onLink }: Props) {
  const { title, subtitle, details, goalKind, goal, reward, rewardKind, perPlayer, rewardsLeft, endsAt, optIn, link, mine } = campaign;
  const dialog = useDialogFocus<HTMLElement>(onClose);
  const isInfo = goalKind === 'info';
  return (
    <div className="promo-detail-backdrop" onClick={onClose}>
      <section className="promo-detail" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="promo-detail-title" onClick={(e) => e.stopPropagation()}>
        <header className="promo-detail-art">
          <img src={campaignArt(campaign)} alt="" onError={showFallbackArt} />
          <div className="promo-detail-titles">
            {!isInfo && <span className="promo-detail-tag"><FactText fact={rewardFact(rewardKind, reward)} /></span>}
            <h3 id="promo-detail-title">{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="promo-detail-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="promo-detail-body">
          <p className="promo-detail-live"><i aria-hidden="true" /><span>Running now</span> · <span>Ends</span> <time dateTime={endsAt}>{fmtLocalDate(endsAt)}</time></p>
          {details && <p className="campaign-details">{details}</p>}
          {!isInfo && (
            <ul className="campaign-facts">
              <li><FactText fact={goalFact(goalKind, goal)} /></li>
              <li><FactText fact={rewardFact(rewardKind, reward)} /></li>
              {perPlayer > 1 && <li><FactText fact={{ label: 'Rewards per player', value: count(perPlayer) }} /></li>}
              {rewardsLeft !== null && <li><FactText fact={{ label: 'Rewards left', value: count(rewardsLeft) }} /></li>}
            </ul>
          )}
          {!isInfo && <p className="campaign-note">Rewards are paid to your balance at once, for as long as there are rewards left.</p>}
          {!isInfo && goalKind !== 'join' && <p className="campaign-note">Hands at private tables do not count.</p>}
          {isSignedIn && <Progress campaign={campaign} />}
          {isSignedIn && !isInfo && !optIn && !mine && <p className="campaign-state">You do not need to join. Your progress counts automatically.</p>}
          <div className="promo-detail-actions">
            <button type="button" className="promo-detail-later" onClick={onClose}>{mine || isInfo ? 'Close' : 'Not now'}</button>
            {!isInfo && !isSignedIn ? <button type="button" className="promo-detail-optin" onClick={onSignIn}>Sign in to take part</button>
              : optIn && !mine ? <button type="button" className="promo-detail-optin" disabled={isBusy} onClick={onJoin}>Opt in</button>
                : link ? <button type="button" className="promo-detail-optin" onClick={() => onLink(link)}>Open</button> : null}
          </div>
        </div>
      </section>
    </div>
  );
}
