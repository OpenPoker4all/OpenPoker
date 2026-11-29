import React from 'react';
import { OCEAN_TIERS, rankArt, type OceanTier } from '../../lib/oceanRank';
import './ocean-tiers.css';

type State = 'done' | 'current' | 'locked';

const stateOf = (t: OceanTier, current: OceanTier | null): State => {
  if (!current) return 'locked';
  if (t.rank === current.rank) return 'current';
  return t.rank < current.rank ? 'done' : 'locked';
};

/** The Fish-to-Shark ladder as rank cards. With `current`, reached ranks are marked and the player's rank is lit. */
export function OceanTierCards({ current = null }: { current?: OceanTier | null }) {
  return (
    <ol className="otc" aria-label="Ocean ranks, Fish to Shark">
      {OCEAN_TIERS.map((t) => {
        const state = stateOf(t, current);
        return (
          <li key={t.name} className={`otc-card is-${state}`} style={{ '--metal': t.metal } as React.CSSProperties} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="otc-rank">Rank {t.rank + 1}</span>
            {state === 'current' && <span className="otc-flag">You</span>}
            {state === 'done' && <span className="otc-tick" aria-label="Reached">✓</span>}
            <span className="otc-badge"><img src={rankArt(t)} alt="" loading="lazy" /></span>
            <b className="otc-name">{t.name}</b>
            <span className="otc-min">{t.min === 0 ? 'Starting rank' : <><strong>{t.min.toLocaleString()}</strong> Ocean Points</>}</span>
          </li>
        );
      })}
    </ol>
  );
}
