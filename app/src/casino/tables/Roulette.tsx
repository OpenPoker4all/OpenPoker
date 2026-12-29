import React, { useRef, useState } from 'react';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound } from '../audio/casinoSound';
import { stakeOf } from '../logic/bets';
import { OUTSIDE, colorOf, numberSpot, spotWins, toRequest } from '../logic/roulette';
import { BetStack } from '../ui/Chip';
import { GameStage, type StageHandle } from '../ui/GameStage';
import { casinoPost, pause, useAlive, useWallet } from '../ui/useCasino';
import { SpinHistory, useSpinHistory, type Spin } from './RouletteHistory';
import { RouletteWheel, type WheelHandle } from './RouletteWheel';
import { BetDock, useSpotBets, type SpotBets } from './useSpotBets';

type Reply = Readonly<{ number: number; payout: number; balance: number; spin: Spin }>;
const NUMBERS = Array.from({ length: 36 }, (_, i) => i + 1);
const LAST_NUMBERS = 12;

export function Roulette() {
  const { navigate, toast } = useApp();
  const { user, balance, stake, settle } = useWallet();
  const alive = useAlive();
  const stage = useRef<StageHandle>(null);
  const wheel = useRef<WheelHandle>(null);
  const [busy, setBusy] = useState(false);
  const [landed, setLanded] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const history = useSpinHistory(user?.id);
  const bets = useSpotBets({ single: false, balance, locked: busy, name: 'Roulette' });

  const spin = async () => {
    if (!user) { navigate('/login'); return; }
    if (busy) return;
    const placed = bets.take();
    if (!placed.length) return;
    const total = stakeOf(placed);
    stage.current?.dismiss();
    setBusy(true); setLanded(null); setStatus(`${playMoney(total)} on the table. No more bets.`);
    stake(total);
    const roll = casinoSound.loop('wheel-roll', { volume: 0.7 });
    try {
      const r = await casinoPost<Reply>('roulette', { bets: toRequest(placed) });
      if (!alive.current) { void settle(); return; }
      window.setTimeout(() => roll.stop(1.2), 3300);
      await wheel.current?.spin(r.number);
      if (!alive.current) { void settle(); return; }
      casinoSound.play('ball-drop');
      setLanded(r.number); history.add(r.spin);
      setStatus(`${r.number} ${colorOf(r.number)}. ${r.payout ? `${playMoney(r.payout)} paid back.` : 'No win this time.'}`);
      await pause(650);
      void settle(r.balance);
      await stage.current?.finish({ payout: r.payout, stake: total, anyPayout: true });
      if (alive.current) bets.finish();
    } catch (e: any) {
      if (alive.current) { toast({ kind: 'error', title: 'Roulette', body: e.message }); setStatus(''); history.reload(); /* the spin may have settled before the answer was lost */ }
      void settle();
    } finally {
      roll.stop();
      if (alive.current) setBusy(false);
    }
  };

  return (
    <GameStage
      ref={stage} world="salon" name="roulette" tab="roulette" title="Roulette" subtitle="European single-zero wheel." balance={balance} status={status}
      rules={<Rules />} dock={<BetDock bets={bets} busy={busy} action="Spin" onPlay={spin} hint="Tap any number or box" loggedIn={!!user} />}
    >
      <div className="cg-roulette">
        <div className="cg-wheel-side">
          <RouletteWheel ref={wheel} />
          {landed !== null && <b className={`cg-landed is-${colorOf(landed)}`} aria-hidden="true">{landed}</b>}
          <ol className="cg-past" aria-label="Last numbers">{history.spins.slice(0, LAST_NUMBERS).map((s) => <li key={s.id} className={`is-${colorOf(s.number)}`}>{s.number}</li>)}</ol>
        </div>
        <Layout bets={bets} busy={busy} landed={landed} />
        <SpinHistory spins={history.spins} failed={history.failed} />
      </div>
    </GameStage>
  );
}

function Layout({ bets, busy, landed }: { bets: SpotBets; busy: boolean; landed: number | null }) {
  const cell = (spot: string, label: string, odds: string, className: string, style?: React.CSSProperties, face?: string) => {
    const amount = bets.totals[spot] ?? 0;
    const won = landed !== null && spotWins(spot, landed);
    return (
      <button key={spot} type="button" className={`cg-cell ${className}${won && amount ? ' is-won' : won && spot === numberSpot(landed ?? -1) ? ' is-hit' : ''}`} style={style} disabled={busy} onClick={() => bets.place(spot)}
        aria-label={`${label}, pays ${odds}${amount ? `, your bet ${playMoney(amount)}` : ''}`}>
        <span>{face ?? label}</span><BetStack amount={amount} won={won} />
      </button>
    );
  };
  return (
    <div className="cg-layout" role="group" aria-label="Betting table">
      {cell(numberSpot(0), 'Number 0', '35:1', 'is-green cg-zero', undefined, '0')}
      {NUMBERS.map((n) => cell(numberSpot(n), `Number ${n}`, '35:1', `is-${colorOf(n)} cg-number`, { ['--c' as string]: Math.floor((n - 1) / 3), ['--r' as string]: (n - 1) % 3 }, String(n)))}
      {OUTSIDE.map((o) => cell(o.kind, o.label, o.odds, `cg-out is-${o.kind}`, undefined, o.kind.startsWith('column') ? '2:1' : undefined))}
    </div>
  );
}

function Rules() {
  return (
    <>
      <p>Pick a chip, then tap numbers and boxes to place as many bets as you like. The wheel has 37 pockets, 0 to 36.</p>
      <table><tbody>
        <tr><th>Bet</th><th>Pays</th></tr>
        <tr><td>Single number, including 0</td><td>35:1</td></tr>
        <tr><td>Dozen or column (12 numbers)</td><td>2:1</td></tr>
        <tr><td>Red or black, even or odd, 1-18 or 19-36</td><td>1:1</td></tr>
      </tbody></table>
      <p>Zero wins only the bet on 0. All other bets lose when it lands.</p>
    </>
  );
}
