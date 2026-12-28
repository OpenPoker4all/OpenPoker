// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react';
import { PlayingCard } from '../Card';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { replayHand, type HandChecks, type ReplayStep, type StoredHand } from '../../lib/handReplay';
import { chipText } from '../../lib/tournamentMoney';
import { useDialogFocus } from '../../lib/useDialogFocus';

const STEP_MS = 900;
const STREETS = { preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River' } as const;
const ACTIONS: Record<string, string> = { fold: 'folds', check: 'checks', call: 'calls', bet: 'bets', raise: 'raises to' };
const CHECKS: { key: keyof HandChecks; label: string }[] = [
  { key: 'cards', label: 'Every card was dealt once' },
  { key: 'bets', label: 'The bets add up to the pot' },
  { key: 'payout', label: 'The payout and the fee add up to the pot' },
  { key: 'actions', label: 'Every action fits what the player put in' },
];

function StepText({ step, amount }: { step: ReplayStep; amount: (chips: number) => string }) {
  if (step.kind === 'posts') return <span>Blinds and antes are in</span>;
  if (step.kind === 'deal') return <span>{STREETS[step.street]}</span>;
  if (step.kind === 'result') return <span>The hand is over</span>;
  return <><b translate="no">{step.nick}</b> <span>{step.kind === 'returned' ? 'takes back' : ACTIONS[step.action ?? ''] ?? step.action}</span>{!!step.amount && <span className="gold"> {amount(step.amount)}</span>}</>;
}

/** One stored hand, step by step, with everyone's cards and whether the record adds up. */
export function HandEvidence({ hand, onClose, onPlayer }: { hand: StoredHand & Record<string, any>; onClose: () => void; onPlayer?: (id: number) => void }) {
  const { steps, board, boards, checks, repeatedCards, isReplayable } = useMemo(() => replayHand(hand), [hand]);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = steps.length - 1;
  const step = steps[Math.min(at, last)];
  const amount = (chips: number) => chipText(chips, Boolean(hand.whole_chips));
  const dialog = useDialogFocus<HTMLDivElement>(onClose);
  const rake = Number(hand.result?.rake) || 0;

  useEffect(() => { setAt(0); setPlaying(false); }, [hand]);
  useEffect(() => {
    if (!playing) return;
    if (at >= last) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setAt(at + 1), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, at, last]);
  const go = (to: number) => { setPlaying(false); setAt(Math.max(0, Math.min(last, to))); };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide hand-evidence-modal" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Hand replay" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h3><span>Hand</span> <span translate="no" className="hand-evidence-id">{hand.hand_id}</span></h3><button className="title-icon" aria-label="Close" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <p className="muted small hand-evidence-about"><span translate="no">{hand.table_name}</span> · {hand.game} · {fmtLocalDate(hand.created_at)}</p>
          <div className="hand-evidence-table">
            <div className="hand-evidence-board">
              {board.length ? board.map((card, i) => <PlayingCard key={`${card}-${i}`} card={i < step.board ? card : '??'} size="mini" />) : <span className="muted small">No board</span>}
            </div>
            <div className="hand-evidence-pot"><span>Pot</span> <b>{amount(step.pot)}</b></div>
            {step.kind === 'result' && boards.length > 1 && boards.slice(1).map((other, n) => (
              <div key={n} className="hand-evidence-board">{other.map((card, i) => <PlayingCard key={`${card}-${i}`} card={card} size="mini" />)}</div>
            ))}
            <p className="hand-evidence-step" aria-live="polite"><StepText step={step} amount={amount} /></p>
            {step.kind === 'result' && isReplayable && <p className="muted small hand-evidence-end"><span>{hand.result?.reason === 'fold' ? 'Everyone else folded' : 'Showdown'}</span> · <span>Fee</span> {amount(rake)}</p>}
          </div>
          {!isReplayable && <p className="muted small">Only the end of this hand can be shown, not each step.</p>}
          {isReplayable && <div className="hand-evidence-controls">
            <button type="button" className="btn btn-ghost btn-sm" aria-label="One step back" disabled={at === 0} onClick={() => go(at - 1)}>‹</button>
            <button type="button" className="btn btn-gold btn-sm" onClick={() => { if (at >= last) setAt(0); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play the hand'}</button>
            <button type="button" className="btn btn-ghost btn-sm" aria-label="One step forward" disabled={at === last} onClick={() => go(at + 1)}>›</button>
            <input type="range" aria-label="Step of the hand" min={0} max={last} value={at} onChange={(e) => go(Number(e.target.value))} />
            <span className="muted small">{at + 1} / {steps.length}</span>
          </div>}
          <ul className="hand-evidence-seats">
            {step.seats.map((seat) => {
              const state = seat.folded ? 'Folded' : seat.won > 0 ? 'Won' : seat.allIn ? 'All-in' : '';
              return (
                <li key={seat.key} className={`${seat.folded ? 'is-out' : ''}${step.nick === seat.nick ? ' is-acting' : ''}${seat.won > 0 ? ' is-winner' : ''}`}>
                  <div className="hand-evidence-name">
                    {onPlayer && Number.isInteger(seat.id) && !seat.isBot ? <button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(Number(seat.id))}>{seat.nick}</button> : <b translate="no">{seat.nick}</b>}
                    {seat.isBot && <span className="own-badge">Bot</span>}{hand.meta?.button === seat.seat && <span className="own-badge">Dealer</span>}{state && <span className={`own-badge${seat.won > 0 ? ' ok' : ''}`}>{state}</span>}
                  </div>
                  <div className="hand-evidence-cards">{seat.cards.length ? seat.cards.map((card, i) => <PlayingCard key={`${card}-${i}`} card={card} size="mini" dim={seat.folded} />) : <span className="muted small">No cards recorded</span>}</div>
                  <dl><div><dt>Stack</dt><dd>{amount(seat.stack)}</dd></div>{seat.won > 0 ? <div><dt>Won</dt><dd className="gold">{amount(seat.won)}</dd></div> : seat.paidIn === null && isReplayable && <div><dt>Bet</dt><dd>{amount(seat.bet)}</dd></div>}
                    {seat.paidIn !== null && <div><dt>Put in</dt><dd>{amount(seat.paidIn)}</dd></div>}{seat.jackpot > 0 && <div><dt>Jackpot</dt><dd className="gold">{amount(seat.jackpot)}</dd></div>}</dl>
                </li>
              );
            })}
          </ul>
          {isReplayable && (
            <details className="hand-evidence-steps">
              <summary>Every action</summary>
              <ol>{steps.map((item, i) => <li key={i}><button type="button" className="ma-text-button" aria-current={i === at ? 'step' : undefined} onClick={() => go(i)}><StepText step={item} amount={amount} /></button></li>)}</ol>
            </details>
          )}
          <ul className="hand-evidence-checks" aria-label="Checks of this record">
            {CHECKS.map(({ key, label }) => (
              <li key={key} className={checks[key] === null ? 'is-unknown' : checks[key] ? 'is-ok' : 'is-wrong'}>
                <span aria-hidden="true">{checks[key] === null ? '–' : checks[key] ? '✓' : '!'}</span> <span>{label}</span> <b>{checks[key] === null ? 'Not enough recorded' : checks[key] ? 'Yes' : 'No'}</b>
                {key === 'cards' && repeatedCards.length > 0 && <b translate="no"> {repeatedCards.join(' ')}</b>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
