import { playMoney } from '../../lib/tournamentMoney';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { breakLeaderboardRows, type BreakLeaderboardRow } from '../../lib/breakLeaderboard';
import { seatFlag } from '../../lib/seatFlag';
import './break-leaderboard.css';

const TICK_MS = 1000;
const two = (n: number) => String(n).padStart(2, '0');

type Props = {
  tournamentId?: string;
  breakUntil?: number | null;
  bb: number;
  walletKind?: string;
  bounty?: boolean;
  myId?: number | string | null;
};

/**
 * GG's break popup: when a break starts, the countdown and the ten chip leaders with what their
 * place pays now. Shown once per break; the X closes it and the break card on the felt stays.
 */
export function BreakLeaderboard({ tournamentId, breakUntil, bb, walletKind, bounty, myId }: Props) {
  const [now, setNow] = useState(Date.now());
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [rows, setRows] = useState<BreakLeaderboardRow[] | null>(null);
  const [error, setError] = useState('');
  const open = !!tournamentId && !!breakUntil && breakUntil > now && dismissed !== breakUntil;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!open || !tournamentId) return;
    let live = true;
    setRows(null); setError('');
    let timer: number;
    const load = () => api.tournament(tournamentId)
      .then((detail: any) => {
        if (!live) return;
        setError('');
        setRows(breakLeaderboardRows({ players: detail.players || [], payouts: detail.payouts || [], bb, walletKind, formatMoney: playMoney, bounty }));
      })
      .catch((e: any) => { if (live) setError(e?.message || 'Could not load the chip counts'); })
      .finally(() => { if (live) timer = window.setTimeout(load, 5000); });
    void load();
    return () => { live = false; window.clearTimeout(timer); };
  }, [open, breakUntil, tournamentId, bb, walletKind, bounty]);

  if (!open || !breakUntil) return null;
  const secs = Math.max(0, Math.ceil((breakUntil - now) / 1000));

  return (
    <section className="break-board" role="dialog" aria-label="Players are now on break">
      <button className="break-board-close" aria-label="Close" onClick={() => setDismissed(breakUntil)}>×</button>
      <h3>Players are now on break</h3>
      <b className="break-board-time">{two(Math.floor(secs / 60))}:{two(secs % 60)}</b>
      {error && <p className="break-board-note">{error}</p>}
      {!error && !rows && <p className="break-board-note">Loading chip counts…</p>}
      {rows && (
        <table>
          <thead><tr><th>Rank</th><th>Players</th><th>Chips (BB)</th><th>Award</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={String(row.id) === String(myId) ? 'me' : undefined}>
                <td>{row.rank}</td>
                <td className="break-board-nick"><span aria-hidden="true">{seatFlag(row.nick, row.country)}</span> {row.nick}</td>
                <td>{row.chips}{row.bbs && <small> ({row.bbs})</small>}</td>
                <td className="break-board-award">{row.award}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
