import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SlotGame } from '../../lib/slotGames';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound } from '../audio/casinoSound';
import { paidSymbol, planReels, type SlotLine } from '../logic/reels';
import { winTier } from '../logic/win';
import { ChipRack } from '../ui/Chip';
import { GameStage, type StageHandle } from '../ui/GameStage';
import { casinoPost, pause, useAlive, usePlayKey, useWallet } from '../ui/useCasino';
import { SLOT_WORLD } from '../worlds';
import { Paytable, type SlotRules } from './Paytable';
import { Reels, type Grid, type ReelsHandle } from './Reels';
import { symbolArt, symbolName } from './symbols';

type SpinReply = Readonly<{ grid: Grid; lines: readonly SlotLine[]; win: number; balance: number }>;

const QUICK_KEY = 'openplayers.quickSpin';
const MIN_SPIN_MS = 260;
const LINE_CYCLE_MS = 1700;
const IDLE_GRID: Grid = [['cherry', 'wild', 'bell'], ['seven', 'star', 'lemon'], ['diamond', 'wild', 'clover'], ['bell', 'seven', 'cherry'], ['clover', 'diamond', 'star']];
const readQuick = () => { try { return localStorage.getItem(QUICK_KEY) === '1'; } catch { return false; } };

function useSlotRules(id: string): SlotRules | null {
  const [rules, setRules] = useState<SlotRules | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/games/slots/${encodeURIComponent(id)}/paytable`).then((r) => (r.ok ? r.json() : null)).then((r) => { if (live) setRules(r); }).catch(() => { /* the paytable dialog says so */ });
    return () => { live = false; };
  }, [id]);
  return rules;
}

/** Steps through the winning lines one by one after showing them all. */
function useLineCycle(lines: readonly SlotLine[]): number | null {
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    setActive(null);
    if (lines.length < 2) return undefined;
    const timer = window.setInterval(() => setActive((a) => (a === null ? 0 : a + 1 >= lines.length ? null : a + 1)), LINE_CYCLE_MS);
    return () => window.clearInterval(timer);
  }, [lines]);
  return active;
}

export function SlotMachine({ game }: { game: SlotGame }) {
  const { navigate, toast } = useApp();
  const { user, balance, stake, settle } = useWallet();
  const alive = useAlive();
  const world = SLOT_WORLD[game.id] ?? 'olympus';
  const rules = useSlotRules(game.id);
  const stage = useRef<StageHandle>(null);
  const reels = useRef<ReelsHandle>(null);
  const [bet, setBet] = useState(game.bets[Math.min(1, game.bets.length - 1)]);
  const [spinning, setSpinning] = useState(false);
  const [quick, setQuick] = useState(readQuick);
  const [lines, setLines] = useState<readonly SlotLine[]>([]);
  const [last, setLast] = useState<{ win: number; bet: number } | null>(null);
  const grid = useRef<Grid>(IDLE_GRID);
  const active = useLineCycle(lines);
  const paylines = useMemo(() => rules?.paylines ?? [], [rules]);

  useEffect(() => { casinoSound.warm(['reel-start', 'reel-stop', 'reel-spin', 'riser', 'lose', 'push', `win-${world}` as 'win-olympus']); }, [world]);

  const land = useCallback(async (result: Grid, fast: boolean) => {
    let riser = false;
    await reels.current?.land(result, planReels(result, paylines, fast), (reel, suspenseNext) => {
      casinoSound.play('reel-stop', { rate: 0.9 + reel * 0.07, pan: (reel - 2) * 0.3, volume: 0.8 });
      if (result[reel].includes('wild')) stage.current?.burst({ kind: 'star', x: 0.26 + reel * 0.12, y: 0.45, count: 9 });
      if (suspenseNext && !riser) { riser = true; casinoSound.play('riser', { volume: 0.7 }); }
    });
    grid.current = result;
  }, [paylines]);

  const spin = async () => {
    if (!user) { navigate('/login'); return; }
    if (spinning) return;
    if (balance < bet) { toast({ kind: 'error', title: game.name, body: 'Not enough Play Money for this bet. Choose a smaller chip or claim your free chips in Rewards.' }); return; }
    stage.current?.dismiss();
    setSpinning(true); setLines([]); setLast(null);
    stake(bet);
    casinoSound.play('reel-start');
    const whirr = casinoSound.loop('reel-spin', { volume: 0.55 });
    reels.current?.start();
    try {
      const [res] = await Promise.all([casinoPost<SpinReply>('slot', { bet, game: game.id }), pause(quick ? 0 : MIN_SPIN_MS)]);
      if (!alive.current) { void settle(); return; }
      await land(res.grid, quick);
      if (!alive.current) { void settle(); return; }
      setLines(res.lines); setLast({ win: res.win, bet });
      void stage.current?.finish({ payout: res.win, stake: bet });
      if (world === 'olympus' && winTier(res.win, bet) === 'big') stage.current?.burst({ kind: 'spark', x: 0.5, y: 0.1, count: 60, angle: 90, spread: 120 });
      void settle(res.balance);
    } catch (e: any) {
      if (alive.current) { await land(grid.current, true); toast({ kind: 'error', title: game.name, body: e.message }); }
      void settle();
    } finally {
      whirr.stop();
      if (alive.current) setSpinning(false);
    }
  };
  usePlayKey(spin, !spinning);

  const toggleQuick = () => setQuick((q) => { try { localStorage.setItem(QUICK_KEY, q ? '0' : '1'); } catch { /* keeps for this visit */ } return !q; });
  const line = active === null ? null : lines[active];
  const paid = line ?? (lines.length === 1 ? lines[0] : null);
  const result = !last ? '' : last.win > last.bet ? `Win ${playMoney(last.win)}` : last.win ? `${playMoney(last.win)} back` : 'No win this time';

  return (
    <GameStage
      ref={stage} world={world} name="slot" title={game.name} subtitle={`${game.tagline} · ${game.volatility} volatility`} balance={balance}
      back={{ label: 'All slots', to: '/slots' }} status={spinning ? '' : result}
      rules={<Paytable game={game} rules={rules} bet={bet} />}
      dock={(
        <>
          <ChipRack amounts={game.bets} value={bet} onSelect={setBet} disabled={spinning} label="Bet per spin" />
          <div className="cg-readout" aria-hidden="true">
            <small>{paid ? `Line ${paid.line + 1}` : 'Bet'}</small>
            {paid ? <b><img src={symbolArt(game.id, paidSymbol(paid))} alt="" />{paid.count}× {symbolName(game.id, paidSymbol(paid))} {playMoney(paid.amount)}</b> : <b>{result || playMoney(bet)}</b>}
          </div>
          <button type="button" className="cg-toggle" aria-pressed={quick} onClick={toggleQuick}>Quick</button>
          <button type="button" className={'cg-spin' + (spinning ? ' is-busy' : '')} disabled={spinning} onClick={spin}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 11-2.6-5.9M20 3v4.5h-4.5" /></svg>
            <span>{user ? 'Spin' : 'Log in'}</span>
          </button>
        </>
      )}
    >
      <div className="cg-cabinet"><Reels ref={reels} game={game.id} initial={IDLE_GRID} paylines={paylines} lines={lines} active={active} /></div>
    </GameStage>
  );
}
