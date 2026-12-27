import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound } from '../audio/casinoSound';
import { stakeOf } from '../logic/bets';
import { canDouble, handTotal, isNatural, totalLabel } from '../logic/blackjack';
import { CARD, OPEN_CARD_MS, READ_FLIP_MS } from '../logic/cards';
import { GameCard } from '../ui/GameCard';
import { GameStage, type StageHandle } from '../ui/GameStage';
import { casinoPost, pause, useAlive, useWallet } from '../ui/useCasino';
import { useSeenCards } from '../ui/useSeenCards';
import { BetDock, BetZone, useSpotBets } from './useSpotBets';

type Reply = Readonly<{
  active?: boolean; player: readonly string[]; dealer: readonly string[]; bet?: number; done?: boolean; payout?: number; stake?: number; result?: 'win' | 'push' | 'lose' | 'bust'; balance?: number;
}>;
type Phase = 'bet' | 'dealing' | 'turn' | 'dealer' | 'over';
const HOLE = '??';
const DRAW_MS = OPEN_CARD_MS + 150;
const RESULT: Readonly<Record<string, string>> = Object.freeze({ win: 'You win', push: 'Push. Your bet is returned', lose: 'Dealer wins', bust: 'Bust' });

export function Blackjack() {
  const { navigate, toast } = useApp();
  const { user, balance, stake: takeStake, accepted, settle } = useWallet();
  const alive = useAlive();
  const stage = useRef<StageHandle>(null);
  const [phase, setPhase] = useState<Phase>('bet');
  const [player, setPlayer] = useState<readonly string[]>([]);
  const [dealer, setDealer] = useState<readonly string[]>([]);
  const [bet, setBet] = useState(0);
  const [outcome, setOutcome] = useState('');
  const [waiting, setWaiting] = useState(false);
  const busy = phase !== 'bet' && phase !== 'over';
  const bets = useSpotBets({ single: true, balance, locked: busy, name: 'Blackjack' });

  const slide = async (to: typeof setPlayer, card: string, ms: number = CARD.gap) => {
    casinoSound.play('card-slide', { rate: 0.85 + Math.random() * 0.1 });
    if (card !== HOLE) void pause(CARD.openAt).then(() => { if (alive.current) casinoSound.play('card-flip', { volume: 0.6 }); });
    to((cards) => [...cards, card]);
    await pause(ms);
  };

  /** Turns the hole card, draws the dealer's cards one by one, then pays. */
  const finish = useCallback(async (r: Reply, stake: number) => {
    setPhase('dealer');
    if (r.result !== 'bust') {
      await pause(500);
      casinoSound.play('card-flip');
      setDealer(r.dealer.slice(0, 2));
      await pause(CARD.flip + 350);
      for (const card of r.dealer.slice(2)) { if (!alive.current) { void settle(); return; } await slide(setDealer, card, DRAW_MS); }
    } else await pause(500);
    if (!alive.current) { void settle(); return; }
    const natural = r.result === 'win' && isNatural(r.player);
    setPhase('over');
    setOutcome(natural ? 'Blackjack!' : r.result === 'win' && handTotal(r.dealer).total > 21 ? 'Dealer busts. You win' : RESULT[r.result ?? 'lose']);
    void settle(r.balance);
    bets.finish(); // before the banner, so it never clears chips already placed for the next hand
    await stage.current?.finish({ payout: r.payout ?? 0, stake, ...(natural ? { title: 'Blackjack!', cue: 'blackjack' as const } : {}) });
  }, [alive, bets, settle]);

  /** Shows the hand the server holds, if any. A blackjack stands by itself. */
  const resume = async (): Promise<boolean> => {
    const r = await casinoPost<Reply>('blackjack', { action: 'state' });
    if (!alive.current || !r.active) return false;
    const amount = r.bet ?? 0;
    setPlayer(r.player); setDealer([r.dealer[0], HOLE]); setBet(amount); setOutcome('');
    bets.restore([{ spot: 'hand', amount }]);
    if (!isNatural(r.player)) { setPhase('turn'); return true; }
    setPhase('dealing');
    const end = await casinoPost<Reply>('blackjack', { action: 'stand' })
      .catch((e: unknown) => { if (alive.current) setPhase('turn'); throw e; }); // the player can stand by hand
    if (alive.current) await finish(end, amount);
    return true;
  };

  /** A reply went missing or was refused: go back to whatever the server says. */
  const recover = async (e: any, otherwise: Phase) => {
    void settle();
    if (!alive.current) return;
    toast({ kind: 'error', title: 'Blackjack', body: e.message });
    try {
      if (await resume() || !alive.current) return;
      if (otherwise === 'turn') { bets.finish(); setOutcome('That hand is over. Your balance is up to date.'); setPlayer([]); setDealer([]); }
      setPhase('bet');
    } catch { if (alive.current) setPhase(otherwise); /* still offline: the next tap tries again */ }
  };

  const act = async (action: 'hit' | 'stand' | 'double') => {
    if (phase !== 'turn' || waiting) return;
    setWaiting(true);
    const doubled = action === 'double';
    if (doubled) { takeStake(bet); casinoSound.play('chip-stack'); }
    try {
      const r = await casinoPost<Reply>('blackjack', { action });
      if (!alive.current) { void settle(); return; }
      if (action !== 'stand') await slide(setPlayer, r.player[r.player.length - 1], DRAW_MS);
      if (r.done) { await finish(r, r.stake ?? bet); return; }
      // Nothing beats 21, so the hand stands by itself.
      if (handTotal(r.player).total === 21) { const end = await casinoPost<Reply>('blackjack', { action: 'stand' }); if (alive.current) await finish(end, bet); }
    } catch (e: any) { await recover(e, 'turn'); } finally { if (alive.current) setWaiting(false); }
  };

  const deal = async () => {
    if (!user) { navigate('/login'); return; }
    if (busy) return;
    const placed = bets.take();
    if (!placed.length) return;
    const amount = stakeOf(placed);
    stage.current?.dismiss();
    setPhase('dealing'); setPlayer([]); setDealer([]); setOutcome(''); setBet(amount);
    takeStake(amount);
    try {
      const r = await casinoPost<Reply>('blackjack', { action: 'deal', bet: amount });
      if (!alive.current) { void settle(); return; }
      accepted();
      await slide(setPlayer, r.player[0]); await slide(setDealer, r.dealer[0]); await slide(setPlayer, r.player[1]); await slide(setDealer, HOLE, CARD.slide + 100);
      if (!alive.current) return;
      if (isNatural(r.player)) { const end = await casinoPost<Reply>('blackjack', { action: 'stand' }); if (alive.current) await finish(end, amount); return; }
      setPhase('turn');
    } catch (e: any) { await recover(e, 'bet'); }
  };

  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    resume().catch(() => { /* offline: dealing finds the open hand again */ });
    // Resumes once per visit.
  }, [signedIn]);

  const seenPlayer = useSeenCards(player, CARD.openAt + READ_FLIP_MS);
  const seenDealer = useSeenCards(dealer, dealer.length === 2 ? READ_FLIP_MS : CARD.openAt + READ_FLIP_MS);
  const dealerShown = seenDealer.filter((c) => c !== HOLE);
  const mine = handTotal(seenPlayer).total;
  const status = phase === 'turn' ? `You have ${totalLabel(player)}. Dealer shows ${totalLabel(dealer.slice(0, 1))}.` : outcome;
  const zoneBets = phase === 'bet' || phase === 'over' ? bets : { ...bets, totals: { hand: bet } };
  return (
    <GameStage
      ref={stage} world="salon" name="blackjack" tab="blackjack" title="Blackjack" subtitle="Blackjack pays 3 to 2. Dealer stands on 17." balance={balance} status={status} rules={<Rules />}
      dock={phase === 'turn' || phase === 'dealer' ? (
        <>
          <button type="button" className="cg-act" disabled={phase !== 'turn' || waiting} onClick={() => act('stand')}>Stand</button>
          <button type="button" className="cg-act is-main" disabled={phase !== 'turn' || waiting} onClick={() => act('hit')}>Hit</button>
          <button type="button" className="cg-act" disabled={phase !== 'turn' || waiting || !canDouble(player, bet, balance)} onClick={() => act('double')}>Double {playMoney(bet)}</button>
        </>
      ) : <BetDock bets={bets} busy={busy} action="Deal" onPlay={deal} hint="Tap the betting circle" loggedIn={signedIn} />}
    >
      <div className="cg-felt cg-felt-blackjack">
        <img className="cg-shoe" src="/assets/ui/casino-games/props/shoe.webp" alt="" />
        <div className="cg-hand is-dealer">
          <h2>Dealer {!!dealerShown.length && <b className="cg-total">{totalLabel(dealerShown)}</b>}</h2>
          <div className="cg-cards">{dealer.length ? dealer.map((c, i) => <GameCard key={i} card={c} faceUp={c !== HOLE} />) : <><span className="cg-card-slot" /><span className="cg-card-slot" /></>}</div>
        </div>
        <p className="cg-outcome">{outcome || (phase === 'bet' ? 'Blackjack pays 3 to 2' : '')}</p>
        <div className={'cg-hand is-you' + (outcome.includes('win') && phase === 'over' || outcome === 'Blackjack!' ? ' is-won' : '')}>
          <div className="cg-cards">{player.length ? player.map((c, i) => <GameCard key={i} card={c} dim={mine > 21} />) : <><span className="cg-card-slot" /><span className="cg-card-slot" /></>}</div>
          <h2>You {!!seenPlayer.length && <b className={'cg-total' + (mine > 21 ? ' is-bust' : '')}>{totalLabel(seenPlayer)}</b>}</h2>
        </div>
        <BetZone spot="hand" label="Bet" odds="1:1" bets={zoneBets} busy={busy} className="is-circle" />
      </div>
    </GameStage>
  );
}

function Rules() {
  return (
    <>
      <p>Get closer to 21 than the dealer without going over. Faces count ten and an ace counts one or eleven.</p>
      <table><tbody>
        <tr><th>Result</th><th>Pays</th></tr>
        <tr><td>Win</td><td>1:1</td></tr><tr><td>Blackjack (ace and ten on the first two cards)</td><td>3:2</td></tr><tr><td>Push</td><td>Bet returned</td></tr>
      </tbody></table>
      <p>The dealer draws to 16 and stands on every 17. Double adds a second equal bet, deals one card and ends your turn. There is no split or insurance. A blackjack against a dealer 21 is a push.</p>
    </>
  );
}
