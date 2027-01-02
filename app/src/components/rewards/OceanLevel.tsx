import React from 'react';
import { oceanRank, rankArt } from '../../lib/oceanRank';
import { OceanTierCards } from '../ocean/OceanTierCards';
import { appLocale } from '../../lib/appLocale';

/** OpenPlayers Rewards level (reference 048): fish hero, Water Points progress and the tier parchment. */
export function OceanLevel({ points, gems, onAbout }: { points: number; gems: number; onAbout: () => void }) {
  const { tier, next, pct, left, played: total } = oceanRank(points);

  return (
    <div className="ocean">
      <div className="ocean-hero">
        <div className="ocean-gems"><span className="ocean-gem" aria-hidden="true" />{gems.toLocaleString(appLocale())} {gems === 1 ? 'Gem' : 'Gems'}</div>
        <div className="ocean-bubble">Every journey<br />starts here</div>
        <img className="ocean-fish" src={rankArt(tier)} alt={tier.name} />
        <div className="ocean-hero-copy">
          <h2>{tier.name}</h2>
          <p>{total.toLocaleString(appLocale())} Water Points · Cashback <b className="ocean-cashback">~{tier.cashback}%</b></p>
        </div>
        <div className="ocean-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${tier.name} progress`}>
          <div className="ocean-progress-fill" style={{ width: `${pct}%` }} />
          <span>{next ? `${total.toLocaleString(appLocale())} / ${next.min.toLocaleString(appLocale())} Water Points` : 'Top rank'}</span>
          <img src={rankArt(next ?? tier)} alt="" />
        </div>
      </div>

      <p className="ocean-caption">
        {next
          ? <>Rank up to <b>{next.name}</b> with <b>{left.toLocaleString(appLocale())} more Water Points</b>: 100 for every 1 Play Money of rake you pay.</>
          : <>You reached the top of the reef — <b>Shark</b>.</>}
      </p>

      <OceanTierCards current={tier} points={total} />

      <div className="ocean-more">
        <button type="button" onClick={onAbout}>More about OpenPlayers Rewards ↗</button>
      </div>
    </div>
  );
}
