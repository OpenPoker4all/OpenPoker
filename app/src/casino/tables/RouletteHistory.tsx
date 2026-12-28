// The player's own spins: what went on the table each time and what came back.
import React, { useCallback, useEffect, useState } from 'react';
import { playMoney, signedMoney } from '../../lib/tournamentMoney';
import { colorOf } from '../logic/roulette';
import { casinoHistory, useAlive } from '../ui/useCasino';

export type Spin = Readonly<{ id: number; number: number; stake: number; payout: number; created_at: string }>;
const KEPT = 50;

/** Newest first, each spin once: a slow load never drops or repeats a spin added meanwhile. */
const merge = (a: readonly Spin[], b: readonly Spin[]): readonly Spin[] => (
  [...new Map([...a, ...b].map((s) => [s.id, s])).values()].sort((x, y) => y.id - x.id).slice(0, KEPT)
);

export function useSpinHistory(userId: number | undefined) {
  const alive = useAlive();
  const [spins, setSpins] = useState<readonly Spin[]>([]);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => {
    if (!userId) return;
    casinoHistory<{ spins: Spin[] }>('roulette')
      .then((r) => { if (alive.current) { setSpins((s) => merge(s, r.spins)); setFailed(false); } })
      .catch(() => { if (alive.current) setFailed(true); });
  }, [userId, alive]);
  useEffect(() => { setSpins([]); setFailed(false); reload(); }, [reload]);
  const add = useCallback((spin: Spin) => setSpins((s) => merge(s, [spin])), []);
  return { spins, failed, add, reload };
}

export function SpinHistory({ spins, failed }: { spins: readonly Spin[]; failed: boolean }) {
  return (
    <section className="cg-spins" aria-label="Your spins">
      <h2>Your spins</h2>
      {failed && <p role="alert">Earlier spins could not be loaded.</p>}
      {!spins.length && !failed && <p>Your bet and winnings appear here after each spin.</p>}
      {spins.length > 0 && (
        <div className="cg-spins-scroll" tabIndex={0} role="group" aria-label="Bets and winnings">
          <table>
            <thead><tr><th scope="col">Number</th><th scope="col">Bet</th><th scope="col">Won</th><th scope="col">Net</th></tr></thead>
            <tbody>{spins.map((s) => {
              const net = s.payout - s.stake;
              return (
                <tr key={s.id}>
                  <td><b className={`is-${colorOf(s.number)}`}>{s.number}</b></td>
                  <td>{playMoney(s.stake)}</td>
                  <td className={s.payout ? 'is-paid' : undefined}>{playMoney(s.payout)}</td>
                  <td className={net > 0 ? 'is-up' : net < 0 ? 'is-down' : undefined}>{signedMoney(net)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
