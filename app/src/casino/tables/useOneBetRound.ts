// A round at a one-bet table (Baccarat, Dragon Tiger, Sic Bo): place, play, reveal, pay.
import { useRef, useState } from 'react';
import type { StageHandle } from '../ui/GameStage';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { stakeOf } from '../logic/bets';
import { casinoPost, useAlive, useWallet } from '../ui/useCasino';
import { useSpotBets } from './useSpotBets';

type Reply<R> = Readonly<{ result: R; payout: number; balance: number }>;
export const pushed = (payout: number, stake: number): string => (payout > stake ? `You win ${playMoney(payout)}` : payout === stake ? 'Your bet is returned' : 'No win this time');

/** `reveal` plays the result out; the payout shows only after it. */
export function useOneBetRound<R>({ game, name, reset, reveal, describe, label }: Readonly<{
  game: string; name: string; reset: () => void; reveal: (result: R) => Promise<void>; describe: (result: R) => string; label: (spot: string) => string;
}>) {
  const { navigate, toast } = useApp();
  const wallet = useWallet();
  const alive = useAlive();
  const stage = useRef<StageHandle>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<string>('');
  const [announced, setAnnounced] = useState('');
  const count = useRef(0);
  const bets = useSpotBets({ single: true, balance: wallet.balance, locked: busy, name });

  const play = async () => {
    if (!wallet.user) { navigate('/login'); return; }
    if (busy) return;
    const placed = bets.take();
    if (!placed.length) return;
    const stake = stakeOf(placed);
    const { spot } = placed[0];
    stage.current?.dismiss();
    setBusy(true); setOutcome(''); reset();
    wallet.stake(stake);
    try {
      const r = await casinoPost<Reply<R>>('tablegame', { game, bet: stake, pick: spot });
      if (!alive.current) { void wallet.settle(); return; }
      count.current += 1;
      setAnnounced(`Bet ${count.current} placed: ${playMoney(stake)} on ${label(spot)}`);
      await reveal(r.result);
      if (!alive.current) { void wallet.settle(); return; }
      const text = `${describe(r.result)}. ${pushed(r.payout, stake)}`;
      setOutcome(text); setAnnounced(text);
      void wallet.settle(r.balance);
      await stage.current?.finish({ payout: r.payout, stake });
      if (alive.current) bets.finish();
    } catch (e: any) {
      if (alive.current) toast({ kind: 'error', title: name, body: e.message });
      void wallet.settle();
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return { ...wallet, stage, busy, outcome, announced, bets, play };
}
