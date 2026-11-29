import React from 'react';
import { oceanRank, rankArt } from '../../lib/oceanRank';
import { OceanTierCards } from '../ocean/OceanTierCards';

/** DanGG Rewards level (reference 048): fish hero, Play Money progress and the tier parchment. */
export function OceanLevel({ played, gems, onAbout }: { played: number; gems: number; onAbout: () => void }) {
  const { tier, next, pct, left, played: total } = oceanRank(played);

  return (
    <div className="ocean">
      <div className="ocean-hero">
        <div className="ocean-gems"><span className="ocean-gem" aria-hidden="true" />{gems.toLocaleString()}</div>
        <div className="ocean-bubble">Every journey<br />starts here</div>
        <img className="ocean-fish" src={rankArt(tier)} alt={tier.name} />
        <div className="ocean-hero-copy">
          <h2>{tier.name}</h2>
          <p>{total.toLocaleString()} Play Money bet in poker</p>
        </div>
        <div className="ocean-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${tier.name} progress`}>
          <div className="ocean-progress-fill" style={{ width: `${pct}%` }} />
          <span>{next ? `${total.toLocaleString()} / ${next.min.toLocaleString()} Play Money` : 'Top rank'}</span>
          <img src={rankArt(next ?? tier)} alt="" />
        </div>
      </div>

      <p className="ocean-caption">
        {next
          ? <>Rank up to <b>{next.name}</b> by betting <b>{left.toLocaleString()} more Play Money</b> in poker hands.</>
          : <>You reached the top of the reef — <b>Shark</b>.</>}
      </p>

      <OceanTierCards current={tier} />

      <div className="ocean-more">
        <button type="button" onClick={onAbout}>More about DanGG Rewards ↗</button>
      </div>
    </div>
  );
}
