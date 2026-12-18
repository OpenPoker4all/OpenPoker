import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import { PlayingCard } from '../Card';
import { seatSpot, tvAmount, tvStatus, type TvSeat, type TvTable } from '../../lib/tvTable';
import { playName } from '../../lib/tournamentMoney';

const POLL_MS = 2000;
const TONES = ['green', 'blue', 'violet', 'red'] as const;

/**
 * The live hands for OpenPlayers.TV. Polls /api/tv only while the row is on screen and the tab
 * is visible; keeps the last good answer when a poll fails.
 */
export function useTvTables(rowRef: React.RefObject<HTMLElement | null>): TvTable[] {
  const [tables, setTables] = useState<TvTable[]>([]);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    let onScreen = false;
    let timer = 0;
    let alive = true;
    const poll = async () => {
      window.clearTimeout(timer);
      if (!alive || !onScreen || document.hidden) return;
      try {
        const res = await api.tv();
        if (alive) setTables(Array.isArray(res.tables) ? res.tables : []);
      } catch {
        // Keep showing the last hands; the next poll tries again.
      }
      if (alive) timer = window.setTimeout(poll, POLL_MS);
    };
    const seen = new IntersectionObserver(([entry]) => {
      const was = onScreen;
      onScreen = !!entry?.isIntersecting;
      if (onScreen && !was) poll();
    });
    seen.observe(row);
    const visible = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      seen.disconnect();
      document.removeEventListener('visibilitychange', visible);
    };
  }, [rowRef]);
  return tables;
}

function initial(nick: string): string {
  return (nick.trim()[0] || '?').toUpperCase();
}

function Seat({ p, table }: { p: Extract<TvSeat, { nick: string }>; table: TvTable }) {
  const at = seatSpot(p.seat, table.seats);
  const acting = table.actor === p.seat && !['ended', 'showdown', 'idle'].includes(table.street);
  const won = p.winAmount > 0;
  const shown = p.cards.some((c) => c !== '??');
  const cls = ['tvl-seat', acting && 'acting', p.folded && 'folded', won && 'won', p.allIn && 'allin'].filter(Boolean).join(' ');
  return (
    <span className={cls} style={{ left: `${at.x}%`, top: `${at.y}%` }}>
      {p.inHand && !p.folded && p.cards.length > 0 && (
        <span className={`tvl-hole${shown ? ' shown' : ''}`}>
          {p.cards.map((c, i) => <PlayingCard key={i} card={c} size="mini" />)}
        </span>
      )}
      <span className="tvl-avatar">
        {p.avatar ? <img src={p.avatar} alt="" /> : <b>{initial(p.nick)}</b>}
      </span>
      <span className="tvl-stack">{won ? `+${tvAmount(table.kind, p.winAmount)}` : p.allIn ? 'All-in' : tvAmount(table.kind, p.stack)}</span>
      {acting && <span className="tvl-nick">{p.nick}</span>}
      {table.button === p.seat && <span className="tvl-dealer">D</span>}
    </span>
  );
}

function Bets({ table }: { table: TvTable }) {
  return (
    <>
      {table.players.map((p) => {
        if (p.empty || !(p.bet > 0)) return null;
        const at = seatSpot(p.seat, table.seats, true);
        return <span key={p.seat} className="tvl-bet" style={{ left: `${at.x}%`, top: `${at.y}%` }}>{tvAmount(table.kind, p.bet)}</span>;
      })}
    </>
  );
}

/** One OpenPlayers.TV tile drawing a live hand: seats, bets, board, pot and whose turn it is. */
export function TvLiveTable({ table, slot }: { table: TvTable; slot: number }) {
  const { navigate } = useApp();
  const seated = table.players.filter((p) => !p.empty).length;
  const status = tvStatus(table);
  return (
    <button
      type="button"
      className={`hf-tv tvl tone-${TONES[slot % TONES.length]}`}
      onClick={() => navigate(`/table/${encodeURIComponent(table.id)}?observe=1`)}
      aria-label={`Watch ${playName(table.name)} live, ${status}, ${seated} of ${table.seats} seated`}
    >
      <span className="tvl-stage" aria-hidden="true">
        <span className="tvl-felt">
          <span className="tvl-center">
            {table.pot > 0 && <span className="tvl-pot">{tvAmount(table.kind, table.pot)}</span>}
            <span className="tvl-board">
              {table.board.map((c, i) => <PlayingCard key={`${table.handNo}-${i}-${c}`} card={c} size="mini" className="tvl-deal" />)}
            </span>
          </span>
          <Bets table={table} />
          {table.players.map((p) => {
            if (!p.empty) return <Seat key={p.seat} p={p} table={table} />;
            const at = seatSpot(p.seat, table.seats);
            return <span key={p.seat} className="tvl-empty" style={{ left: `${at.x}%`, top: `${at.y}%` }} />;
          })}
        </span>
        <span className="tvl-live">Live</span>
        <span className="tvl-hand">Hand #{table.handNo}</span>
      </span>
      <span className="hf-tv-body">
        <b>{playName(table.event || table.name)}</b>
        <span className="hf-tv-meta">
          <i className="hf-tv-stakes">{tvAmount(table.kind, table.sb)}/{tvAmount(table.kind, table.bb)}</i>
          <small className="tvl-status">{status}</small>
        </span>
        <em className="hf-tv-watch" aria-hidden="true">Watch</em>
      </span>
    </button>
  );
}
