import { fieldLabel } from '../lib/fieldCount';
import { localShort } from '../lib/serverTime';
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { PROMO_ART } from '../lib/promoArt';
import { appLocale } from '../lib/appLocale';
import { eventPlayMoney, playMoney, playName } from '../lib/tournamentMoney';
import { listedPrizePool, POOL_GROWS_TEXT } from '../lib/tournamentPrizes';
import { battleGroups, battleTopEvents } from '../lib/battleLobby';

const NOTES = [
  ['9 of 18 survive', 'Rush stage: play fast, finish in the top half.'],
  ['All-in shootout', 'After 10 minutes the short stacks go all-in.'],
  ['Final Table Stage', 'Mystery bounties are revealed at the final table.'],
];

/** Battle Royale lobby (reference 11): rush stages, buy-in tiles, prize pools. */
export function BattleLobby() {
  const { navigate } = useApp();
  const [events, setEvents] = useState<any[] | null>(null);
  const [feed, setFeed] = useState<{ total: number; items: any[] }>({ total: 0, items: [] });

  useEffect(() => {
    api.tournaments()
      .then((r) => setEvents((r.tournaments || []).filter((t: any) => String(t.mode).toUpperCase() === 'MYSTERY' || /mystery/i.test(t.name))))
      .catch(() => setEvents([]));
  }, []);

  useEffect(() => {
    api.mysteryFeed().then(setFeed).catch(() => {});
  }, []);

  const groups = useMemo(() => battleGroups(events || []), [events]);
  const top = useMemo(() => battleTopEvents(events || []).slice(0, 8), [events]);
  const biggest = top[0];

  return (
    <div className="battle">
      <div className="battle-hero">
        <div className="battle-hero-bg" style={{ backgroundImage: `url('${PROMO_ART.battle}')` }} />
        <div className="battle-hero-copy">
          <div className="battle-kicker">BATTLE ROYALE</div>
          <h2>Survive the rush. Reveal the bounty.</h2>
          <div className="battle-notes">
            {NOTES.map(([title, body]) => (
              <div key={title}><b>{title}</b><span>{body}</span></div>
            ))}
          </div>
        </div>
      </div>

      <div className="battle-tiles">
        {groups.map((group) => (
          <button key={group.key} type="button" className="battle-tile" onClick={() => navigate(`/tournaments?id=${encodeURIComponent(group.events[0].id)}`)}>
            <span className="battle-buy">Buy-in {group.buyin}</span>
            <span className="battle-up">{group.upTo ? 'up to' : 'Prize pool'}</span>
            {group.upTo ? <b>{group.upTo}</b> : <span className="battle-grows">{POOL_GROWS_TEXT}</span>}
            <span className="battle-players">♟ {fieldLabel(group)}</span>
          </button>
        ))}
        {events && !groups.length && <div className="list-empty">No Battle Royale events scheduled right now.</div>}
      </div>

      <div className="battle-join">
        <button type="button" className="battle-join-btn" disabled={!biggest} onClick={() => biggest && navigate(`/tournaments?id=${encodeURIComponent(biggest.id)}`)}>Join Now</button>
        <button type="button" className="battle-more" onClick={() => navigate('/tournaments')}>Battle Royale details ↗</button>
      </div>

      <aside className="battle-side">
        <div className="battle-side-head">Epic Mystery Jackpot Bounties</div>
        <div className="battle-total">{playMoney(feed.total || 0, true)}</div>
        {!!feed.items.length && (
          <div className="battle-feed">
            {feed.items.map((it, i) => (
              <div key={i} className="battle-feed-row">
                <b>{playMoney(it.amount, true)}</b>
                <span>{it.nick}</span>
                <small>{it.buyin != null ? `Buy-in ${playMoney((it.buyin || 0) + (it.fee || 0))} · ` : ''}{localShort(it.created_at)}</small>
              </div>
            ))}
          </div>
        )}
        <div className="battle-side-sub">Mystery prize pools</div>
        {top.map((t) => (
          <button key={t.id} type="button" className="battle-pool" onClick={() => navigate(`/tournaments?id=${encodeURIComponent(t.id)}`)}>
            <b>{listedPrizePool(t) > 0 ? eventPlayMoney(t, listedPrizePool(t), true) : '—'}</b>
            <span>{playName(t.name)}</span>
            <small>Buy-in {eventPlayMoney(t, (t.buyin || 0) + (t.fee || 0))} · {new Date(t.start_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
          </button>
        ))}
        {!top.length && <div className="battle-pool muted">No mystery events yet.</div>}
      </aside>
    </div>
  );
}
