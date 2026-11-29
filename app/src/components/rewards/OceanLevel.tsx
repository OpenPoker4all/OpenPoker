import React from 'react';
import { OCEAN_TIERS, oceanRank, shortAmount } from '../../lib/oceanRank';

/** DanGG Rewards level (reference 048): fish hero, Play Money progress and the tier parchment. */
export function OceanLevel({ played, gems, onAbout }: { played: number; gems: number; onAbout: () => void }) {
  const { tier, next, pct, left, played: total } = oceanRank(played);

  return (
    <div className="ocean">
      <div className="ocean-hero">
        <div className="ocean-gems"><span className="ocean-gem" aria-hidden="true" />{gems.toLocaleString()}</div>
        <div className="ocean-bubble">Every journey<br />starts here</div>
        <img className="ocean-fish" src={`/assets/ocean/Ocean_Rewards_Rank_${tier.rank}.png`} alt={tier.name} />
        <div className="ocean-hero-copy">
          <h2>{tier.name}</h2>
          <p>{total.toLocaleString()} Play Money bet in poker</p>
        </div>
        <div className="ocean-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${tier.name} progress`}>
          <div className="ocean-progress-fill" style={{ width: `${pct}%` }} />
          <span>{next ? `${total.toLocaleString()} / ${next.min.toLocaleString()} Play Money` : 'Top rank'}</span>
          <img src="/assets/ocean/Ocean_Rewards_Rank_1.png" alt="" />
        </div>
      </div>

      <p className="ocean-caption">
        {next
          ? <>Rank up to <b>{next.name}</b> by betting <b>{left.toLocaleString()} more Play Money</b> in poker hands.</>
          : <>You reached the top of the reef — <b>Shark</b>.</>}
      </p>

      <div className="ocean-tiers" role="table" aria-label="Ocean reward tiers">
        <div className="ocean-tier-row head" role="row">
          <span role="columnheader">Tier</span>
          {OCEAN_TIERS.map((t) => (
            <span key={t.name} role="columnheader" className={t.name === tier.name ? 'on' : ''}>{t.name}</span>
          ))}
        </div>
        <div className="ocean-tier-row icons" role="row">
          <span role="rowheader" />
          {OCEAN_TIERS.map((t) => (
            <span key={t.name} role="cell" className={t.name === tier.name ? 'on' : ''}>
              <img src={`/assets/ocean/Ocean_Rewards_Rank_${t.rank}.png`} alt="" />
            </span>
          ))}
        </div>
        <div className="ocean-tier-row" role="row">
          <span role="rowheader">Play Money<br />bet</span>
          {OCEAN_TIERS.map((t) => <span key={t.name} role="cell" className={t.name === tier.name ? 'on' : ''}>{shortAmount(t.min)}</span>)}
        </div>

      </div>

      <div className="ocean-more">
        <button type="button" onClick={onAbout}>More about DanGG Rewards ↗</button>
      </div>
    </div>
  );
}
