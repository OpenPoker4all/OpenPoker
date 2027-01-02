import React, { useEffect, useRef, useState } from 'react';
import { OCEAN_TIERS, rankArt, rankConditions, type OceanTier } from '../../lib/oceanRank';
import './ocean-tiers.css';
import { appLocale } from '../../lib/appLocale';

type State = 'done' | 'current' | 'locked';

const stateOf = (t: OceanTier, current: OceanTier | null): State => {
  if (!current) return 'locked';
  if (t.rank === current.rank) return 'current';
  return t.rank < current.rank ? 'done' : 'locked';
};

const n = (v: number) => v.toLocaleString(appLocale());

/** The Rookie-to-Shark ladder as rank cards. Tapping a card opens that rank's conditions. */
export function OceanTierCards({ current = null, points }: { current?: OceanTier | null; points?: number }) {
  const [open, setOpen] = useState<OceanTier | null>(null);
  return (
    <>
      <ol className="otc" aria-label="Ocean ranks, Rookie to Shark">
        {OCEAN_TIERS.map((t) => {
          const state = stateOf(t, current);
          return (
            <li key={t.name}>
              <button
                type="button"
                className={`otc-card is-${state}`}
                style={{ '--metal': t.metal } as React.CSSProperties}
                aria-current={state === 'current' ? 'step' : undefined}
                aria-haspopup="dialog"
                aria-label={`${t.name}, rank ${t.rank + 1}: see the conditions`}
                onClick={() => setOpen(t)}
              >
                <span className="otc-rank">Rank {t.rank + 1}</span>
                {state === 'current' && <span className="otc-flag">You</span>}
                {state === 'done' && <span className="otc-tick" aria-hidden="true">✓</span>}
                <span className="otc-badge"><img src={rankArt(t)} alt="" loading="lazy" /></span>
                <b className="otc-name">{t.name}</b>
                <span className="otc-min">{t.min === 0 ? 'Starting rank' : <><strong>{n(t.min)}</strong> Water Points</>}</span>
                <span className="otc-perks"><span><i className="otc-gem" aria-hidden="true" />x{t.gems}</span><span>~{t.cashback}% cashback</span></span>
              </button>
            </li>
          );
        })}
      </ol>
      {open && <RankDialog tier={open} points={points} onClose={() => setOpen(null)} />}
    </>
  );
}

function RankDialog({ tier, points, onClose }: { tier: OceanTier; points?: number; onClose: () => void }) {
  const c = rankConditions(tier, points);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const titleId = `otc-dialog-${tier.rank}`;
  return (
    <div className="otc-backdrop" onClick={onClose}>
      <div className="otc-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ '--metal': tier.metal } as React.CSSProperties} onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} type="button" className="otc-x" aria-label="Close" onClick={onClose}>✕</button>
        <img className="otc-dialog-badge" src={rankArt(tier)} alt="" />
        <span className="otc-rank-label">Rank {tier.rank + 1} of {OCEAN_TIERS.length}</span>
        <h3 id={titleId}>{tier.name}</h3>

        {c.status === 'current' && <p className="otc-status is-current">This is your rank.</p>}
        {c.status === 'reached' && <p className="otc-status is-reached">✓ You reached this rank.</p>}
        {c.status === 'ahead' && (
          <div className="otc-progress">
            <div className="otc-progress-bar"><i style={{ width: `${c.pct}%` }} /></div>
            <p><b>{n(c.toGo)}</b> Water Points to go ({c.pct}% there)</p>
          </div>
        )}

        <dl className="otc-terms">
          <div><dt>To reach it</dt><dd>{tier.min === 0 ? 'Every player starts here' : <><b>{n(c.points)}</b> Water Points</>}</dd></div>
          {tier.min > 0 && <div><dt>That is</dt><dd><b>{n(c.rakePlayMoney)}</b> Play Money of rake paid</dd></div>}
          <div><dt>GEM multiplier</dt><dd><b>x{tier.gems}</b>: every 1 Play Money of rake earns {n(100 * tier.gems)} GEMs at this rank</dd></div>
          <div><dt>Cashback</dt><dd><b>~{tier.cashback}%</b> of your rake back, as GEMs for Play Money vouchers in the GEM Store</dd></div>
          <div><dt>You earn</dt><dd>100 Water Points for every 1 Play Money of rake you pay at Play Money cash tables</dd></div>
          <div><dt>Shared fairly</dt><dd>Each raked pot's rake is shared by the players who put chips in, by how much each put in</dd></div>
          <div><dt>Not counted</dt><dd>Hands that end before the flop, tournaments, Spins, organizer Cash Chip tables and casino games</dd></div>
          <div><dt>Kept</dt><dd>Your points only grow, so once you reach {tier.name} it stays yours</dd></div>
        </dl>
      </div>
    </div>
  );
}
