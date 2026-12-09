import React from 'react';
import { rankArt, type OceanRank } from '../../lib/oceanRank';
import './ocean-rank.css';
import { appLocale } from '../../lib/appLocale';

/** My Page rank line: current sea creature, Water Points bar to the next rank, and what is left. */
export function OceanRankStrip({ rank, onOpen }: { rank: OceanRank; onOpen: () => void }) {
  const { tier, next, pct, played, left } = rank;
  const label = next
    ? `${tier.name}, ${pct}% to ${next.name}: ${left.toLocaleString(appLocale())} Water Points to go`
    : `${tier.name}, top rank`;
  return (
    <button type="button" className="orank" onClick={onOpen} aria-label={label}>
      <img className="orank-icon" src={rankArt(tier)} alt="" />
      <span className="orank-body">
        <span className="orank-top">
          <b>{tier.name}</b>
          <small>{next ? `${played.toLocaleString(appLocale())} / ${next.min.toLocaleString(appLocale())} Water Points` : `${played.toLocaleString(appLocale())} Water Points`}</small>
        </span>
        <span className="orank-bar"><i style={{ width: `${pct}%` }} /></span>
        <small className="orank-next">{next ? <>{`Earn ${left.toLocaleString(appLocale())} more Water Points to become a`} {next.name}</> : 'You are a Shark: the top of the ocean'}</small>
      </span>
      {next && <img className="orank-goal" src={rankArt(next)} alt="" />}
    </button>
  );
}
