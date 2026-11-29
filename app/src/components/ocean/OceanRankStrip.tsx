import React from 'react';
import type { OceanRank } from '../../lib/oceanRank';
import './ocean-rank.css';

/** My Page rank line: current sea creature, Play Money bar to the next rank, and what is left. */
export function OceanRankStrip({ rank, onOpen }: { rank: OceanRank; onOpen: () => void }) {
  const { tier, next, pct, played, left } = rank;
  const label = next
    ? `${tier.name}, ${pct}% to ${next.name}: ${left.toLocaleString()} Play Money left to bet`
    : `${tier.name}, top rank`;
  return (
    <button type="button" className="orank" onClick={onOpen} aria-label={label}>
      <img className="orank-icon" src={`/assets/ocean/Ocean_Rewards_Rank_${tier.rank}.png`} alt="" />
      <span className="orank-body">
        <span className="orank-top">
          <b>{tier.name}</b>
          <small>{next ? `${played.toLocaleString()} / ${next.min.toLocaleString()} Play Money` : `${played.toLocaleString()} Play Money bet`}</small>
        </span>
        <span className="orank-bar"><i style={{ width: `${pct}%` }} /></span>
        <small className="orank-next">{next ? `Bet ${left.toLocaleString()} more Play Money in poker to become a ${next.name}` : 'You are a Shark: the top of the ocean'}</small>
      </span>
      {next && <img className="orank-goal" src={`/assets/ocean/Ocean_Rewards_Rank_${next.rank}.png`} alt="" />}
    </button>
  );
}
