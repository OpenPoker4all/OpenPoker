import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound, type LoopHandle } from '../audio/casinoSound';
import { cashValue, elapsedFor, hundredthsAt, pointAt, viewFor } from '../logic/crash';
import { ChipRack } from '../ui/Chip';
import { GameStage, type StageHandle } from '../ui/GameStage';
import { casinoPost, isGone, useAlive, usePlayKey, useWallet } from '../ui/useCasino';
import { CrashPlot, LiveMultiplier, type Flight } from './CrashPlot';

type Status = Readonly<{ bet: number; elapsed: number; multiplier: number; crashed: boolean; crash: number | null; status: 'live' | 'cashed' | 'crashed' }>;
type Cashout = Readonly<{ won: boolean; multiplier: number; payout?: number; crash: number }>;
type Past = Readonly<{ id: string; at: number; won: boolean }>;

const SAVED = 'ggpoker.crashRound';
const POLL_MS = 200;
const BETS = Object.freeze([100, 500, 1000, 5000, 10000]);
const IDLE: Flight = Object.freeze({ phase: 'idle', from: 0, ended: null });
const remember = (round: { roundId: string; startedAt: number } | null) => {
  try { if (round) localStorage.setItem(SAVED, JSON.stringify(round)); else localStorage.removeItem(SAVED); } catch { /* the round still plays; it just cannot resume after a reload */ }
};

/** What cashing out now is worth, refreshed a few times a second for the button. */
function CashValue({ bet, flight }: { bet: number; flight: Flight }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => { const t = window.setInterval(() => setNow(performance.now()), 60); return () => window.clearInterval(t); }, []);
  return <>{playMoney(cashValue(bet, hundredthsAt(now - flight.from)))}</>;
}

export function Crash() {
  const { navigate, toast } = useApp();
  const { user, balance, stake, accepted, settle } = useWallet();
  const alive = useAlive();
  const stage = useRef<StageHandle>(null);
  const engine = useRef<LoopHandle | null>(null);
  const [bet, setBet] = useState(500);
  const [roundId, setRoundId] = useState<string | null>(null);
  const [flight, setFlight] = useState<Flight>(IDLE);
  const [busy, setBusy] = useState(false);
  const [past, setPast] = useState<readonly Past[]>([]);
  const [status, setStatus] = useState('');
  const live = flight.phase === 'live';

  const endedId = useRef('');
  const cashing = useRef(false);

  const end = useCallback((phase: 'cashed' | 'crashed', at: number, id: string) => {
    engine.current?.stop(phase === 'crashed' ? 0.05 : 0.8); engine.current = null;
    remember(null); endedId.current = id;
    setFlight((f) => ({ ...f, phase, ended: elapsedFor(at) }));
    setPast((list) => (list.some((p) => p.id === id) ? list : [{ id, at, won: phase === 'cashed' }, ...list].slice(0, 10)));
  }, []);

  const crash = useCallback((at: number, id: string) => {
    if (endedId.current === id) return;
    end('crashed', at, id);
    casinoSound.play('explosion');
    const tip = pointAt(elapsedFor(at), viewFor(elapsedFor(at)));
    stage.current?.burst({ kind: 'spark', x: 0.07 + tip.x * 0.83, y: 0.8 - tip.y * 0.5, count: 60, colors: ['#ffb454', '#ff5a3c', '#ffe08a'] });
    setStatus(`Crashed at ${at.toFixed(2)} times. No win this time.`);
    void settle();
  }, [end, settle]);

  /** The server no longer has this round: it restarted, or an operator cleared it. */
  const lost = useCallback(() => {
    engine.current?.stop(0.3); engine.current = null;
    remember(null); setRoundId(null); setFlight(IDLE);
    setStatus('This round is no longer running. Your balance is up to date.');
    toast({ kind: 'error', title: 'Crash', body: 'This round is no longer running. Your balance is up to date.' });
    void settle();
  }, [settle, toast]);

  const fly = useCallback((id: string, elapsed: number) => {
    setRoundId(id); setFlight({ phase: 'live', from: performance.now() - elapsed, ended: null });
    engine.current?.stop(0);
    engine.current = casinoSound.loop('rocket-hum', { volume: 0.6 });
  }, []);
  useEffect(() => () => engine.current?.stop(0.2), []);

  // A round in flight survives a reload.
  const resume = useCallback(() => {
    let saved: { roundId?: string } | null = null;
    try { saved = JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { remember(null); }
    if (!saved?.roundId) return;
    const id = saved.roundId;
    casinoPost<Status>('crash', { action: 'status', roundId: id }).then((r) => {
      if (!alive.current) return;
      if (r.status !== 'live') { remember(null); return; }
      setBet(r.bet); fly(id, r.elapsed);
    }).catch((e: unknown) => { if (isGone(e)) remember(null); });
  }, [alive, fly]);
  const signedIn = !!user;
  useEffect(() => { if (signedIn) resume(); }, [resume, signedIn]);

  // The server decides when the round ends. Between replies the page draws the same curve and stays in step with it.
  useEffect(() => {
    if (!live || !roundId) return undefined;
    let active = true;
    let pending = false;
    const poll = window.setInterval(async () => {
      if (pending) return;
      pending = true;
      const asked = performance.now();
      try {
        const r = await casinoPost<Status>('crash', { action: 'status', roundId });
        if (!active || cashing.current) return; // the cash-out reply decides
        if (r.crashed) crash(r.crash ?? r.multiplier, roundId);
        else if (r.status === 'cashed') {
          end('cashed', r.multiplier, roundId);
          setStatus(`Cashed out at ${r.multiplier.toFixed(2)} times.`);
          void settle();
        }
        else {
          const from = (asked + performance.now()) / 2 - r.elapsed;
          setFlight((f) => (f.phase === 'live' && Math.abs(from - f.from) > 40 ? { ...f, from } : f));
          engine.current?.setRate(Math.min(2.4, 1 + r.elapsed / 9000));
        }
      } catch (e) { if (active && isGone(e)) lost(); /* any other lost reply: the next poll catches up */ } finally { pending = false; }
    }, POLL_MS);
    return () => { active = false; window.clearInterval(poll); };
  }, [crash, end, live, lost, roundId, settle]);

  const start = async () => {
    if (!user) { navigate('/login'); return; }
    if (busy || live) return;
    if (balance < bet) { toast({ kind: 'error', title: 'Crash', body: 'Not enough Play Money for this bet. Choose a smaller chip.' }); return; }
    stage.current?.dismiss();
    setBusy(true); setStatus(''); stake(bet);
    try {
      const r = await casinoPost<{ roundId: string; startedAt: number }>('crash', { action: 'start', bet });
      remember(r); // first, so a player who already left can still come back to it
      if (!alive.current) { void settle(); return; }
      accepted();
      casinoSound.play('rocket-launch');
      fly(r.roundId, 0);
    } catch (e: any) {
      if (alive.current) toast({ kind: 'error', title: 'Crash', body: e.message });
      void settle();
      resume(); // a round left open by a lost reply
    } finally { if (alive.current) setBusy(false); }
  };

  const cashOut = async () => {
    if (!roundId || !live || busy) return;
    setBusy(true); cashing.current = true;
    try {
      const r = await casinoPost<Cashout>('crash', { action: 'cashout', roundId });
      if (!alive.current) { void settle(); return; }
      if (!r.won) { crash(r.crash, roundId); return; }
      end('cashed', r.multiplier, roundId);
      setStatus(`Cashed out at ${r.multiplier.toFixed(2)} times for ${playMoney(r.payout ?? 0)}. The rocket would have reached ${r.crash.toFixed(2)}.`);
      void settle();
      void stage.current?.finish({ payout: r.payout ?? 0, stake: bet, cue: r.multiplier < 5 ? 'cash-out' : undefined });
    } catch (e: any) {
      if (alive.current && isGone(e)) lost();
      else if (alive.current) toast({ kind: 'error', title: 'Cash out', body: e.message });
    } finally { cashing.current = false; if (alive.current) setBusy(false); }
  };
  usePlayKey(live ? cashOut : start, !busy);

  return (
    <GameStage
      ref={stage} world="orbit" name="crash" tab="crash" title="Crash" subtitle="Cash out before the rocket blows." balance={balance} status={status} rules={<Rules />}
      dock={(
        <>
          <ChipRack amounts={BETS} value={bet} onSelect={setBet} disabled={live || busy} label="Bet" />
          <div className="cg-readout" aria-hidden="true"><small>Bet</small><b>{playMoney(bet)}</b></div>
          {live
            ? <button type="button" className="cg-act is-main is-cash" disabled={busy} onClick={cashOut}>Cash out <CashValue bet={bet} flight={flight} /></button>
            : <button type="button" className="cg-act is-main" disabled={busy} onClick={start}>{!user ? 'Log in to play' : flight.phase === 'idle' ? 'Launch' : 'Launch again'}</button>}
        </>
      )}
    >
      <div className={`cg-crash is-${flight.phase}`}>
        <CrashPlot flight={flight} />
        <div className="cg-crash-top">
          <LiveMultiplier flight={flight} />
          <span>{flight.phase === 'crashed' ? 'Crashed' : flight.phase === 'cashed' ? 'Cashed out' : live ? 'Climbing' : 'Ready to launch'}</span>
        </div>
        {!!past.length && <ol className="cg-past" aria-label="Last rounds">{past.map((p) => <li key={p.id} className={p.won ? 'is-green' : 'is-red'}>{p.at.toFixed(2)}×</li>)}</ol>}
      </div>
    </GameStage>
  );
}

function Rules() {
  return (
    <>
      <p>Your bet rides the rocket. The multiplier starts at 1.00× and climbs until the rocket blows up. Cash out first and you are paid your bet times the multiplier. If it blows first, the bet is lost.</p>
      <p>The crash point is fixed by the server at launch and cannot change during the flight. Some rounds crash almost at once. A cash-out counts when it reaches the server.</p>
      <p>Bets run from {playMoney(BETS[0])} to {playMoney(BETS[BETS.length - 1])}.</p>
    </>
  );
}
