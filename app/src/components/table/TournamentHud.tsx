import { useEffect, useState } from 'react';
import { emptyPrizePoolText, freerollWithoutPool, satelliteTicketsLabel, tablePrizeText, type PayoutRow } from '../../lib/tournamentPrizes';
import { infoBoxRows } from '../../lib/tournamentInfoBox';
import { BubbleChip } from './BubbleChip';
import { hudBounty, hudModeLabel } from '../../lib/seatBounty';
import { prizeAmount } from '../../lib/tournamentPrizes';
import { appLocale } from '../../lib/appLocale';
import { playMoney } from '../../lib/tournamentMoney';

type MysteryPoolHud = {
  remainingCount: number;
  totalCount: number;
  remainingPool: number;
  highestRemaining: number;
};

type T = {
  clockBlinds?: { sb: number; bb: number; ante: number };
  nextPayout?: number; nextPayoutJump?: {place: number; amount: number} | null;
  anteMode?: string; nextBreakAt?: number | null; breakEndsAt?: number | null;
  name?: string; prizePool?: number; level?: number; mode?: string; bounty?: number; buyin?: number | null; fee?: number | null;
  bountyVariant?: string; progressiveBounty?: boolean; heroBounty?: number;
  playersLeft?: number | null; tables?: number; breakUntil?:number | null; nextBlindAt?: number | null;
  registrationClosesAt?: number | null;
  handForHand?: boolean; handForHandReason?: string | null; bubbleLeft?: number | null;
  payouts?: PayoutRow[]; winner?: unknown;
  mysteryPool?: MysteryPoolHud; mysteryItmUnlocked?: boolean;
  shootoutRound?: number | null;
  fft?: { active?: boolean; levelEveryHands?: number; chessClockMs?: number; seatPickActive?: boolean } | null;
};

/** Tournament HUD on the felt: level, blinds/BB ante, synchronized break, hand-for-hand bubble, Mystery envelopes, FFT & prize pool. */
export function TournamentHud({ tournament, sb, bb, ante, walletKind }: { tournament: T; sb: number; bb: number; ante: number; walletKind?: string }) {
  const blinds = tournament.clockBlinds ?? { sb, bb, ante };
  const amount = (value: number) => prizeAmount(value, walletKind, playMoney);
  // A paid event with nothing collected yet: a short line across the row instead of a zero.
  const emptyPool = emptyPrizePoolText(tournament, tournament.prizePool, amount);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const breakSeconds = Math.max(0, Math.ceil(((tournament.breakUntil ?? 0) - now) / 1000));
  const nextBreakMin = tournament.nextBreakAt && tournament.nextBreakAt > now
    ? Math.ceil((tournament.nextBreakAt - now) / 60_000)
    : null;
  const left = tournament.nextBlindAt ? Math.max(0, Math.ceil((tournament.nextBlindAt - now) / 1000)) : null;
  const tickets = satelliteTicketsLabel(tournament.payouts || [], tournament.playersLeft);
  const bountyRow = hudBounty(tournament, tournament.heroBounty);
  const box = infoBoxRows({ ...tournament, tickets }, now, walletKind, playMoney);
  const mm = left != null ? Math.floor(left / 60) : 0;
  const ss = left != null ? left % 60 : 0;

  return (
    <div className="tt-hud" role="status" aria-label="Tournament status">
      <div className="tt-hud-top">
        <span className="tt-hud-mode">
          {hudModeLabel(tournament)}
        </span>
        <b>{tournament.name || 'Tournament'}</b>
        {tournament.shootoutRound ? <span className="tt-hud-pill tt-pill-crimson">R{tournament.shootoutRound}</span> : null}
        {tournament.fft?.active ? <span className="tt-hud-pill tt-pill-gold">FFT</span> : null}
      </div>
      <div className="tt-hud-box" aria-label="Tournament info">
        <div><span>{box.level}</span><b>{box.clock}</b></div>
        <div><span>{box.prizeLabel}</span><b className="gold">{box.prize}</b></div>
        {box.lateReg && <div><span>Late Reg.</span><b>{box.lateReg}</b></div>}
        <div><span>Players left</span><b className="tt-hud-box-players">{box.playersLeft}</b></div>
      </div>
      {((tournament.handForHand && tournament.handForHandReason === 'final_table') || breakSeconds > 0 || tournament.mysteryPool || tournament.mysteryItmUnlocked === false) && (
        <div className="tt-hud-alerts">
          {breakSeconds > 0 && (
            <span className="tt-hud-pill tt-pill-cyan">☕ Break {Math.floor(breakSeconds / 60)}:{String(breakSeconds % 60).padStart(2, '0')}</span>
          )}
          {tournament.handForHand && tournament.handForHandReason === 'final_table' && (
            <span className="tt-hud-pill tt-pill-amber">⚡ Hand-for-Hand · Final table</span>
          )}
          {tournament.mysteryPool && (
            <span className="tt-hud-pill tt-pill-violet">
              🎁 {tournament.mysteryPool.remainingCount} left · Top {amount(tournament.mysteryPool.highestRemaining)}
            </span>
          )}
          {!tournament.mysteryPool && tournament.mysteryItmUnlocked === false && (
            <span className="tt-hud-pill tt-pill-violet">🔒 Mystery unlocks at ITM</span>
          )}
        </div>
      )}
      {!tournament.winner && (
        <BubbleChip payouts={tournament.payouts || []} playersLeft={tournament.playersLeft}
          handForHand={tournament.handForHand} formatAmount={amount} />
      )}
      <div className="tt-hud-grid">
        <div className="tt-hud-level"><span>Level</span><b>{tournament.level ?? 1}</b></div>
        <div><span>Blinds</span><b>{blinds.sb.toLocaleString(appLocale())}/{blinds.bb.toLocaleString(appLocale())}{blinds.ante ? ` (${tournament.anteMode === 'bb' || tournament.anteMode === 'big-blind' ? 'BB ante ' : 'ante '}${blinds.ante.toLocaleString(appLocale())})` : ''}</b></div>
        {breakSeconds>0 ? <div><span>Break remaining</span><b>{Math.floor(breakSeconds/60)}:{String(breakSeconds%60).padStart(2,'0')}</b></div> : <div><span>Next level</span><b>{left != null ? `${mm}:${String(ss).padStart(2, '0')}` : '—'}</b></div>}
        {!breakSeconds && tournament.nextBreakAt && <div><span>Break in</span><b>{Math.max(0, Math.ceil((tournament.nextBreakAt - now) / 60000))}m</b></div>}
        <div><span>Players left</span><b>{tournament.playersLeft != null ? tournament.playersLeft.toLocaleString(appLocale()) : '—'}</b></div>
        {!freerollWithoutPool(tournament, tournament.prizePool) && <div className={tickets ? 'tt-hud-pool tt-hud-tickets' : 'tt-hud-pool'} style={emptyPool ? { gridColumn: '1 / -1' } : undefined}><span>{tickets ? 'Prize' : 'Prize pool'}</span><b className="gold">{emptyPool ?? tablePrizeText(tournament, walletKind, playMoney)}</b></div>}
        {nextBreakMin != null && nextBreakMin <= 60 && breakSeconds === 0 && (
          <div><span>Next break</span><b>{nextBreakMin}m</b></div>
        )}
        {tournament.nextPayout != null && <div><span>Next payout</span><b className="gold">{amount(tournament.nextPayout)}</b></div>}
        {tournament.nextPayoutJump && <div><span>Increase #{tournament.nextPayoutJump.place}</span><b className="gold">{amount(tournament.nextPayoutJump.amount)}</b></div>}
        {bountyRow && <div><span>{bountyRow.label}</span><b className="gold">{amount(bountyRow.value)}</b></div>}
      </div>
    </div>
  );
}
